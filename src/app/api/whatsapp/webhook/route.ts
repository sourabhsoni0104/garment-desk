import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { handleInbound } from "@/lib/inbound";
import { canRead, transcribe } from "@/lib/loom";
import { langOf, SAY } from "@/lib/people";
import { rateLimit } from "@/lib/security";
import { MAX_UPLOAD, sniffType } from "@/lib/upload";
import { downloadMedia, sendWhatsAppText, verifySignature } from "@/lib/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Meta calls GET once to verify the webhook URL.
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  if (expected && p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === expected) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

type WaMessage = {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
  button?: { text: string };
  audio?: { id: string };
  image?: { id: string; caption?: string };
  document?: { id: string; caption?: string };
  interactive?: { button_reply?: { title: string }; list_reply?: { title: string } };
};
type WaChange = {
  value?: {
    metadata?: { phone_number_id?: string };
    contacts?: { wa_id: string; profile?: { name?: string } }[];
    messages?: WaMessage[];
  };
};

export async function POST(req: NextRequest) {
  if (Number(req.headers.get("content-length") ?? 0) > 1_000_000) return new NextResponse("Too large", { status: 413 });
  const raw = await req.text();
  if (raw.length > 1_000_000) return new NextResponse("Too large", { status: 413 });
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"))) {
    return new NextResponse("Invalid signature", { status: 401 });
  }
  let payload: { entry?: { changes?: WaChange[] }[] };
  try {
    payload = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad JSON", { status: 400 });
  }

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      const phoneNumberId = v?.metadata?.phone_number_id;
      if (!v?.messages?.length || !phoneNumberId) continue; // delivery status callbacks etc.
      const factory = await db.factory.findUnique({ where: { waPhoneNumberId: phoneNumberId } });
      if (!factory) {
        console.warn("[whatsapp] no factory for phone_number_id", phoneNumberId);
        continue;
      }
      for (const m of v.messages) {
        const name = v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? null;
        const body = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
        try {
          const from = { factoryId: factory.id, phone: m.from, senderName: name, channel: "whatsapp" as const, waId: m.id, phoneNumberId };
          if (body) {
            await handleInbound({ ...from, body });
            continue;
          }
          // Meta may deliver the same message twice: do not pay for the same voice note twice.
          if (await db.message.findUnique({ where: { waId: m.id } })) continue;
          const limit = await rateLimit(`media:${factory.id}:${m.from}`, 30, 3600);
          if (m.audio && limit.ok) {
            const media = await downloadMedia(m.audio.id);
            const text = media && (await transcribe(factory.id, media.data, media.mime));
            if (text) {
              await handleInbound({ ...from, body: text, voice: true });
              continue;
            }
            const worker = await db.worker.findFirst({ where: { factoryId: factory.id, phone: m.from } });
            const lang = worker ? langOf(worker) : "en";
            await db.message.create({ data: { factoryId: factory.id, phone: m.from, senderName: name, body: "🎤 Voice note (could not be read)", intent: "other", waId: m.id } });
            await sendWhatsAppText(phoneNumberId, m.from, SAY.noVoice[lang]());
            continue;
          }
          const file = m.image ?? m.document;
          if (file && limit.ok) {
            const media = await downloadMedia(file.id, MAX_UPLOAD);
            const type = media && sniffType(media.data);
            const team = await db.user.findFirst({ where: { factoryId: factory.id, phone: m.from } });
            if (type && !team && canRead(type)) {
              await handleInbound({ ...from, body: file.caption || "(photo of an order)", attachment: { mediaType: type, base64: media!.data.toString("base64") } });
              continue;
            }
          }
          await db.message.create({ data: { factoryId: factory.id, phone: m.from, senderName: name, body: `(${m.type.slice(0, 20)} message)`, intent: "other", waId: m.id } });
          await sendWhatsAppText(phoneNumberId, m.from, "Thanks! I can read text, voice notes and photos of purchase orders. Please send it as one of those. Supplier bills go in the app under Gate entry.");
        } catch (err) {
          console.error("[whatsapp] handler failed", err);
        }
      }
    }
  }
  // Always answer 200 so Meta does not keep retrying.
  return NextResponse.json({ ok: true });
}

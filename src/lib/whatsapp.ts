import "server-only";
import crypto from "node:crypto";

const GRAPH = () => `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || "v21.0"}`;

export function whatsappConfigured() {
  return Boolean(process.env.WHATSAPP_TOKEN);
}

/**
 * Verify Meta's X-Hub-Signature-256 header against the raw request body.
 * Fails closed in production when WHATSAPP_APP_SECRET is missing.
 */
export function verifySignature(rawBody: string, header: string | null): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  if (!header?.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const given = header.slice(7);
  if (!/^[0-9a-f]{64}$/i.test(given)) return false;
  return crypto.timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
}

/** Send a plain text WhatsApp message. Returns false when WhatsApp is not configured or the send fails. */
export async function sendWhatsAppText(phoneNumberId: string, to: string, body: string): Promise<boolean> {
  if (!whatsappConfigured()) return false;
  try {
    const res = await fetch(`${GRAPH()}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: body.slice(0, 4000) } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error("[whatsapp] send failed", res.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[whatsapp] send error", err instanceof Error ? err.message : err);
    return false;
  }
}

/** Download a voice note or photo someone sent us. Returns null when it is missing, too large or refused. */
export async function downloadMedia(mediaId: string, maxBytes = 10 * 1024 * 1024): Promise<{ data: Buffer; mime: string } | null> {
  if (!whatsappConfigured() || !/^\d{5,40}$/.test(mediaId)) return null;
  const headers = { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` };
  try {
    const meta = await fetch(`${GRAPH()}/${mediaId}`, { headers, signal: AbortSignal.timeout(10_000) });
    if (!meta.ok) return null;
    const { url, mime_type, file_size } = (await meta.json()) as { url?: string; mime_type?: string; file_size?: number };
    if (!url || (file_size ?? 0) > maxBytes) return null;
    // The access token goes along with this request, so only ever send it to Meta.
    const host = new URL(url);
    if (host.protocol !== "https:" || !/(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/.test(host.hostname)) return null;
    const file = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(20_000) });
    if (!file.ok || Number(file.headers.get("content-length") ?? 0) > maxBytes) return null;
    const data = Buffer.from(await file.arrayBuffer());
    return data.length > maxBytes ? null : { data, mime: mime_type ?? file.headers.get("content-type") ?? "application/octet-stream" };
  } catch (err) {
    console.error("[whatsapp] media", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Normalise a phone number to digits only with country code (defaults to India). */
export function normalisePhone(p: string | null | undefined): string | null {
  if (!p) return null;
  let d = p.replace(/\D/g, "").slice(0, 15);
  if (!d) return null;
  if (d.length === 10) d = "91" + d;
  if (d.startsWith("0") && d.length === 11) d = "91" + d.slice(1);
  return d.length >= 8 ? d : null;
}

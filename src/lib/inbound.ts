import "server-only";
import { db, logEvent, nextNumber } from "./db";
import { toMinor } from "./format";
import { approvePurchaseOrder, approveSaleOrder, sendPurchaseOrder } from "./approvals";
import { canApprove } from "./auth";
import { hasFeature } from "./features";
import { UserError } from "./input";
import { answer, answerText } from "./insights";
import { classifyInbound, draftSaleOrder, engineNote, readMill, readWorker, type Attachment } from "./loom";
import { langOf, markAttendance, payText, SAY } from "./people";
import { romaniseFloorHindi, normaliseHindiNumbers } from "./rules";
import { applyProduction } from "./production";
import { rateLimit } from "./security";
import { normalisePhone, sendWhatsAppText } from "./whatsapp";

export type InboundMessage = {
  factoryId: string;
  phone: string;
  senderName?: string | null;
  body: string;
  channel: "whatsapp" | "simulator";
  waId?: string;
  phoneNumberId?: string | null;
  /** The text came from a voice note. */
  voice?: boolean;
  /** Photo of a purchase order. */
  attachment?: Attachment;
};

// Replies are fixed text written by us, never model output, so a crafted message
// cannot make the factory's WhatsApp number say something it shouldn't.
const REPLY = {
  new_order: "Thank you! We have received your order and our team is reviewing it. We will confirm shortly.",
  other: "Thanks for your message. Our team will get back to you.",
  throttled: "We have received many messages from this number. Our team will reply shortly.",
  notSupervisor: "Only registered supervisors can post production updates. Ask the owner to add your number in Settings → Team.",
} as const;

/**
 * One pipeline for every inbound chat message (real WhatsApp webhook or the in-app
 * simulator): classify -> act (draft order / production update / status answer) -> reply.
 * Orders are only ever created as drafts.
 */
export async function handleInbound(msg: InboundMessage) {
  const phone = normalisePhone(msg.phone) ?? msg.phone.replace(/\D/g, "").slice(0, 15);
  const body = msg.body.slice(0, 4000);
  if (msg.waId) {
    const dupe = await db.message.findUnique({ where: { waId: msg.waId } });
    if (dupe) return { intent: dupe.intent, reply: null, duplicate: true };
  }

  const [user, buyer, openLots, worker, mill, factory] = await Promise.all([
    db.user.findFirst({ where: { factoryId: msg.factoryId, phone } }),
    db.buyer.findFirst({ where: { factoryId: msg.factoryId, phone } }),
    db.lot.findMany({ where: { factoryId: msg.factoryId, stage: { not: "dispatched" } }, select: { number: true }, take: 100 }),
    db.worker.findFirst({ where: { factoryId: msg.factoryId, phone, active: true } }),
    db.mill.findFirst({ where: { factoryId: msg.factoryId, phone } }),
    db.factory.findUniqueOrThrow({ where: { id: msg.factoryId } }),
  ]);
  const chat = hasFeature(factory, "whatsapp");
  const role = user ? "supervisor" : buyer ? "buyer" : "unknown";
  const senderName = (user?.name ?? worker?.name ?? mill?.name ?? buyer?.name ?? msg.senderName ?? null)?.slice(0, 80) ?? null;

  // Spam / cost protection: at most 40 messages per number per hour go to the AI.
  const throttle = await rateLimit(`inbound:${msg.factoryId}:${phone}`, 40, 3600);
  if (!throttle.ok) {
    await db.message.create({ data: { factoryId: msg.factoryId, channel: msg.channel, direction: "in", phone, senderName, body, intent: "throttled", waId: msg.waId } });
    return { intent: "throttled", reply: null };
  }

  // Claim the message before acting on it: waId is unique, so a second delivery stops here.
  let inbound: { id: string };
  try {
    inbound = await db.message.create({ data: { factoryId: msg.factoryId, channel: msg.channel, direction: "in", phone, senderName, body: msg.voice ? `🎤 ${body}` : body, waId: msg.waId } });
  } catch (e) {
    if (msg.waId && (e as { code?: string }).code === "P2002") return { intent: null, reply: null, duplicate: true };
    throw e;
  }

  // Team, workers and mills have their own short list of things they can do. Buyers continue below.
  const handled = !chat
    ? null
    : user
      ? await teamMessage(msg.factoryId, user, body)
      : worker
        ? await workerMessage(msg.factoryId, worker, body, openLots.map((l) => l.number))
        : mill
          ? await millMessage(msg.factoryId, mill, body)
          : null;
  if (handled) {
    const link = { linkType: handled.linkType ?? null, linkId: handled.linkId ?? null };
    await db.message.update({ where: { id: inbound.id }, data: { intent: handled.intent, ...link } });
    await db.message.create({ data: { factoryId: msg.factoryId, channel: msg.channel, direction: "out", phone, senderName: "Auto-reply", body: handled.reply, intent: handled.intent, ...link } });
    if (msg.channel === "whatsapp" && msg.phoneNumberId) await sendWhatsAppText(msg.phoneNumberId, phone, handled.reply);
    return { intent: handled.intent, reply: handled.reply, ...link };
  }

  const { data: intent } = msg.attachment && !user
    ? { data: { intent: "new_order" as const, lotNumber: null, orderNumber: null, stage: null, qty: null } }
    : await classifyInbound(msg.factoryId, body, role, openLots.map((l) => l.number));
  await db.message.update({ where: { id: inbound.id }, data: { intent: intent.intent } });

  let reply: string = REPLY.other;
  let linkType: string | null = null;
  let linkId: string | null = null;

  if (intent.intent === "production_update" && !user) {
    reply = REPLY.notSupervisor;
  } else if (intent.intent === "production_update" && intent.lotNumber && intent.stage && intent.qty) {
    const r = await applyProduction({
      factoryId: msg.factoryId,
      lotNumber: intent.lotNumber,
      stage: intent.stage,
      qty: intent.qty,
      byName: user!.name,
      source: "whatsapp",
      note: body,
    });
    if (r.ok) {
      linkType = "lot";
      linkId = r.lot.id;
      reply = `✅ ${r.lot.number}: +${r.added} ${intent.stage}. Now cut ${r.lot.cut} · stitched ${r.lot.stitched} · finished ${r.lot.finished} · packed ${r.lot.packed} / ${r.lot.targetQty}.${r.capped ? " (capped at lot target)" : ""}`;
    } else {
      reply = `⚠️ ${r.error}. Please send like: "${openLots[0]?.number ?? "LOT-101"} stitching 120".`;
    }
  } else if (intent.intent === "new_order" && role !== "supervisor") {
    const buyers = await db.buyer.findMany({ where: { factoryId: msg.factoryId }, select: { name: true } });
    const draft = await draftSaleOrder(msg.factoryId, body, msg.attachment, buyers.map((b) => b.name));
    const data = draft.data;
    let buyerId = buyer?.id ?? null;
    if (!buyerId) {
      const created = await db.buyer.create({
        data: { factoryId: msg.factoryId, name: (data.buyerName || senderName || `WhatsApp +${phone}`).slice(0, 120), phone },
      });
      buyerId = created.id;
    }
    const so = await db.saleOrder.create({
      data: {
        factoryId: msg.factoryId,
        number: await nextNumber(msg.factoryId, "so"),
        buyerId,
        buyerName: (data.buyerName || buyer?.name || senderName)?.slice(0, 120) ?? null,
        styleName: data.styleName.slice(0, 120) || "Untitled style",
        garmentType: data.garmentType,
        fabric: data.fabric,
        color: data.color,
        quantity: Math.min(Math.max(0, Math.round(data.quantity)), 10_000_000),
        sizes: JSON.stringify(data.sizes.filter((s) => s.qty > 0)),
        shipDate: data.shipDate && /^\d{4}-\d{2}-\d{2}$/.test(data.shipDate) ? new Date(data.shipDate) : null,
        unitPriceMinor: toMinor(data.unitPrice),
        currency: (data.currency || "INR").slice(0, 3).toUpperCase(),
        notes: data.notes,
        source: "whatsapp",
        rawInput: body,
        aiConfidence: data.confidence,
        aiNotes: engineNote(draft),
      },
    });
    linkType = "saleOrder";
    linkId = so.id;
    await logEvent(msg.factoryId, senderName, "so.drafted", `${so.number} from WhatsApp`);
    reply = `${REPLY.new_order}\nRef: ${so.number}`;
  } else if (intent.intent === "status_query") {
    reply = await statusReply(msg.factoryId, intent.orderNumber, intent.lotNumber, buyer?.id ?? null, !!user);
  }

  await db.message.update({ where: { id: inbound.id }, data: { linkType, linkId } });
  await db.message.create({
    data: { factoryId: msg.factoryId, channel: msg.channel, direction: "out", phone, senderName: "Auto-reply", body: reply, intent: intent.intent, linkType, linkId },
  });
  if (msg.channel === "whatsapp" && msg.phoneNumberId) await sendWhatsAppText(msg.phoneNumberId, phone, reply);

  return { intent: intent.intent, reply, linkType, linkId };
}

async function statusReply(factoryId: string, orderNumber: string | null, lotNumber: string | null, buyerId: string | null, internal: boolean) {
  if (lotNumber) {
    const lot = await db.lot.findFirst({ where: { factoryId, number: lotNumber.toUpperCase().slice(0, 20) }, include: { saleOrder: true } });
    if (lot && (internal || lot.saleOrder.buyerId === buyerId)) {
      return `${lot.number} (${lot.saleOrder.styleName}): ${lot.stage}. Packed ${lot.packed}/${lot.targetQty}.`;
    }
  }
  if (orderNumber) {
    const so = await db.saleOrder.findFirst({ where: { factoryId, number: orderNumber.toUpperCase().slice(0, 20) }, include: { lots: true } });
    // Buyers only see their own orders.
    if (so && (internal || so.buyerId === buyerId)) {
      const packed = so.lots.reduce((a, l) => a + l.packed, 0);
      const ship = so.shipDate ? so.shipDate.toISOString().slice(0, 10) : "TBC";
      return `${so.number} ${so.styleName}: ${so.status.replace("_", " ")}. Packed ${packed}/${so.quantity}. Ship date ${ship}.`;
    }
  }
  return "I could not find that order. Please share the SO number (e.g. SO-101).";
}

type Handled = { intent: string; reply: string; linkType?: string; linkId?: string };
type Person = { id: string; name: string; role: string };

/**
 * Commands from signed-up team members. Approvals need the exact words "approve" and a document
 * number and are matched here in code: the AI is never asked whether something should be approved.
 * Returns null for anything else so the usual production and status handling applies.
 */
async function teamMessage(factoryId: string, user: Person, raw: string): Promise<Handled | null> {
  const t = normaliseHindiNumbers(romaniseFloorHindi(raw)).trim();
  const ok = t.match(/^(?:approve|approved|manzoor)\s+(SO|PO)[-\s#]?(\d+)(\s+(?:and|aur|&)\s+send)?[.!]?$/i);
  if (ok) {
    if (!canApprove(user)) return { intent: "approval", reply: "Only an owner or manager can approve." };
    const number = `${ok[1].toUpperCase()}-${ok[2]}`;
    const who = { id: user.id, name: `${user.name} (WhatsApp)` };
    try {
      if (number.startsWith("SO")) {
        const so = await db.saleOrder.findFirst({ where: { factoryId, number } });
        if (!so) return { intent: "approval", reply: `I could not find ${number}.` };
        const r = await approveSaleOrder(factoryId, so.id, who);
        const extra = r.drafted.length ? `\nMaterials drafted: ${r.drafted.map((d) => d.number).join(", ")}. Reply "approve ${r.drafted[0].number} and send" to order.` : "";
        return { intent: "approval", linkType: "saleOrder", linkId: so.id, reply: r.approved ? `✅ ${number} approved: ${so.quantity} pcs ${so.styleName}.${extra}` : `${number} is already ${so.status.replace("_", " ")}.` };
      }
      const po = await db.purchaseOrder.findFirst({ where: { factoryId, number } });
      if (!po) return { intent: "approval", reply: `I could not find ${number}.` };
      const done = await approvePurchaseOrder(factoryId, po.id, who);
      let reply = done ? `✅ ${number} approved: ${po.quantity} ${po.unit} ${po.fabric}.` : `${number} is already ${po.status.replace("_", " ")}.`;
      if (ok[3] && (done || po.status === "approved")) reply += (await sendPurchaseOrder(factoryId, po.id, who)) ? " Sent to the mill." : " Marked sent, but the WhatsApp message did not go out. Call the mill.";
      return { intent: "approval", linkType: "purchaseOrder", linkId: po.id, reply };
    } catch (e) {
      if (e instanceof UserError) return { intent: "approval", reply: `⚠️ ${e.message}` };
      throw e;
    }
  }

  // "expense 500 tea" / "kharcha 500 chai"
  const spend = t.match(/^(?:expense|kharcha|spent)\s+(?:rs\.?|₹)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:rs|rupees|rupaye|₹)?\s*(.*)$/i);
  if (spend) {
    const amountMinor = toMinor(Number(spend[1].replace(/,/g, "")));
    if (!amountMinor || amountMinor > 10_000_000_00) return { intent: "expense", reply: "I could not read the amount. Send like: expense 500 tea" };
    await db.expense.create({ data: { factoryId, category: "Factory", note: spend[2].slice(0, 200) || null, amountMinor, byName: user.name, source: "whatsapp" } });
    await logEvent(factoryId, { id: user.id, name: user.name }, "expense.added", `₹${amountMinor / 100} ${spend[2].slice(0, 80)}`);
    return { intent: "expense", reply: `✅ Expense saved: ₹${amountMinor / 100}${spend[2] ? `, ${spend[2]}` : ""}.` };
  }

  // Counts for a lot, or the status of one document, are handled by the existing flow.
  if (/\b(LOT|SO|PO)[-\s#]?\d+\b/i.test(t)) return null;
  const a = await answer(factoryId, t, canApprove(user));
  return { intent: "question", reply: answerText(a) };
}

type WorkerRow = NonNullable<Awaited<ReturnType<typeof db.worker.findFirst>>>;

/** Floor workers: attendance, piece counts, tasks and pay, by text or voice note, in their language. */
async function workerMessage(factoryId: string, w: WorkerRow, raw: string, openLots: string[]): Promise<Handled> {
  const lang = langOf(w);
  const c = await readWorker(factoryId, raw, openLots);
  switch (c.kind) {
    case "in": {
      const r = await markAttendance(w, "in", "whatsapp");
      return { intent: "attendance", reply: r.repeat ? SAY.already[lang]() : SAY.in[lang](r.row!.inAt!) };
    }
    case "out": {
      const r = await markAttendance(w, "out", "whatsapp");
      return { intent: "attendance", reply: r.row ? SAY.out[lang](r.row.outAt!) : SAY.noIn[lang]() };
    }
    case "leave": {
      const r = await markAttendance(w, "leave", "whatsapp");
      return { intent: "attendance", reply: r.repeat ? SAY.already[lang]() : SAY.leave[lang]() };
    }
    case "count": {
      const r = await applyProduction({ factoryId, lotNumber: c.lot, stage: c.stage, qty: c.qty, byName: w.name, source: "whatsapp", note: raw, workerId: w.id });
      return r.ok ? { intent: "production_update", linkType: "lot", linkId: r.lot.id, reply: SAY.count[lang](r.lot.number, c.stage, r.added) } : { intent: "production_update", reply: SAY.countFail[lang](r.error) };
    }
    case "tasks": {
      const list = await db.task.findMany({ where: { factoryId, workerId: w.id, status: "open" }, orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }], take: 10, include: { lot: true } });
      return { intent: "task", reply: SAY.tasks[lang](list.map((t) => `• ${t.number}: ${t.title}${t.lot ? ` (${t.lot.number})` : ""}`).join("\n")) };
    }
    case "done": {
      const open = await db.task.findMany({ where: { factoryId, workerId: w.id, status: "open", ...(c.task ? { number: c.task } : {}) }, take: 2 });
      // With exactly one open task there is no doubt which one they mean.
      if (open.length !== 1) return { intent: "task", reply: SAY.which[lang]() };
      await db.task.update({ where: { id: open[0].id }, data: { status: "done", doneAt: new Date() } });
      await logEvent(factoryId, w.name, "task.done", `${open[0].number} ${open[0].title}`);
      return { intent: "task", reply: SAY.done[lang](open[0].number) };
    }
    case "pay":
      return { intent: "pay", reply: await payText(w) };
    default:
      return { intent: "other", reply: SAY.help[lang]() };
  }
}

/** Mills: confirmations, progress, dispatch dates. Only touches purchase orders placed with that mill. */
async function millMessage(factoryId: string, mill: { id: string; name: string }, raw: string): Promise<Handled> {
  const r = await readMill(factoryId, raw);
  const waiting = await db.purchaseOrder.findMany({ where: { factoryId, millId: mill.id, status: { in: ["sent", "part_received"] } }, orderBy: { sentAt: "desc" }, take: 20 });
  const po = r.po ? waiting.find((p) => p.number === r.po) : waiting.length === 1 ? waiting[0] : null;
  if (!r.status) return { intent: "mill_update", linkType: po ? "purchaseOrder" : undefined, linkId: po?.id, reply: "Thank you. Our purchase team will get back to you." };
  if (!po) return { intent: "mill_update", reply: waiting.length ? `Which order? Please send the PO number, for example "${waiting[0].number} ${r.status.replace("_", " ")}".` : "We could not find an open order for you. Our purchase team will check." };
  await updateFromMill(factoryId, po.id, mill.name, r.status, r.date, raw);
  return { intent: "mill_update", linkType: "purchaseOrder", linkId: po.id, reply: `Noted for ${po.number}: ${r.status.replace("_", " ")}${r.date ? `, date ${r.date}` : ""}. Thank you.` };
}

/** Save what a mill said about an order, from chat or from its private page. */
export async function updateFromMill(factoryId: string, poId: string, millName: string, status: string, date: string | null, note: string | null) {
  await db.purchaseOrder.update({ where: { id: poId }, data: { millStatus: status, millNote: note?.slice(0, 300) ?? null, ...(date ? { promisedDate: new Date(date) } : {}) } });
  const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, select: { number: true } });
  await logEvent(factoryId, millName, "po.mill_update", `${po.number} ${status.replace("_", " ")}${date ? `, ${date}` : ""}`);
}

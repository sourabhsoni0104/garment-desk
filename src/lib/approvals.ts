import "server-only";
import { db, logEvent } from "./db";
import { hasFeature } from "./features";
import { fromMinor } from "./format";
import { indiaDay } from "./gst";
import { UserError } from "./input";
import { orderCalendar } from "./planning";
import { draftShortages, ensureStyle } from "./stock";
import { sendWhatsAppText } from "./whatsapp";

type Actor = { id: string; name: string };

/** Everything that follows from approving a sale order. Used by the app and by "approve SO-101" on WhatsApp. */
export async function approveSaleOrder(factoryId: string, orderId: string, actor: Actor) {
  const [so, factory] = await Promise.all([db.saleOrder.findFirst({ where: { id: orderId, factoryId } }), db.factory.findUniqueOrThrow({ where: { id: factoryId } })]);
  if (!so) throw new UserError("Order not found");
  if (!so.quantity) throw new UserError("Set a quantity before approving.");
  // Atomic: only one request can move draft -> approved (no double approval / double message).
  const { count } = await db.saleOrder.updateMany({ where: { id: so.id, factoryId, status: "draft" }, data: { status: "approved", approvedById: actor.id, approvedAt: new Date() } });
  if (count === 0) return { approved: false, drafted: [] };
  await logEvent(factoryId, actor, "so.approved", so.number);

  // Order calendar, counted back from the ship date.
  if (so.shipDate && hasFeature(factory, "merchandising")) {
    for (const s of orderCalendar(so.shipDate.toISOString().slice(0, 10), indiaDay())) {
      await db.milestone.upsert({ where: { saleOrderId_name: { saleOrderId: so.id, name: s.name } }, create: { factoryId, saleOrderId: so.id, name: s.name, dueAt: new Date(s.day) }, update: {} });
    }
  }

  // Fabric, thread and trims: draft purchase orders for whatever stock does not cover.
  let drafted: { id: string; number: string }[] = [];
  if (factory.autoBuy && hasFeature(factory, "materials")) {
    try {
      if (await ensureStyle(factoryId, so.id)) drafted = await draftShortages(factoryId, "Material planner", so.id);
    } catch (err) {
      // The approval stands even if planning fails; the Materials screen shows the shortage.
      console.error("[planner]", err instanceof Error ? err.message : err);
    }
  }

  const buyer = so.buyerId ? await db.buyer.findUnique({ where: { id: so.buyerId } }) : null;
  if (buyer?.phone && factory.waPhoneNumberId) {
    const ship = so.shipDate ? so.shipDate.toISOString().slice(0, 10) : "to be confirmed";
    await notify(factory, buyer.phone, `Order confirmed ✅\n${so.number}: ${so.styleName}, ${so.quantity} pcs. Ship date ${ship}.`, actor.name, "saleOrder", so.id);
  }
  return { approved: true, drafted };
}

export async function approvePurchaseOrder(factoryId: string, poId: string, actor: Actor) {
  const po = await db.purchaseOrder.findFirst({ where: { id: poId, factoryId } });
  if (!po) throw new UserError("Purchase order not found");
  if (!po.quantity) throw new UserError("Set a quantity before approving.");
  const { count } = await db.purchaseOrder.updateMany({ where: { id: po.id, factoryId, status: "draft" }, data: { status: "approved", approvedById: actor.id, approvedAt: new Date() } });
  if (count) await logEvent(factoryId, actor, "po.approved", po.number);
  return count > 0;
}

/** Send an approved PO to the mill on WhatsApp (or just mark it sent when WhatsApp is not connected). */
export async function sendPurchaseOrder(factoryId: string, poId: string, actor: Actor) {
  const po = await db.purchaseOrder.findFirst({ where: { id: poId, factoryId }, include: { mill: true, factory: true } });
  if (!po) throw new UserError("Purchase order not found");
  // Claim the transition first so a double click cannot send twice.
  const { count } = await db.purchaseOrder.updateMany({ where: { id: po.id, factoryId, status: "approved" }, data: { status: "sent", sentAt: new Date() } });
  if (!count) throw new UserError("Approve the PO first.");
  const rate = fromMinor(po.rateMinor);
  const body = [
    `Purchase order ${po.number} from ${po.factory.name}`,
    `${po.fabric}${po.color ? `, ${po.color}` : ""}${po.gsm ? `, ${po.gsm} GSM` : ""}`,
    `Qty: ${po.quantity} ${po.unit}${rate != null ? ` @ ₹${rate}/${po.unit}` : ""}`,
    po.needBy ? `Need by: ${po.needBy.toISOString().slice(0, 10)}` : null,
    po.notes,
    `Please reply "${po.number} confirm" with your delivery date. Thank you.`,
  ].filter(Boolean).join("\n");
  const sent = po.mill?.phone ? await notify(po.factory, po.mill.phone, body, actor.name, "purchaseOrder", po.id) : false;
  await logEvent(factoryId, actor, "po.sent", `${po.number}${sent ? " via WhatsApp" : ""}`);
  return sent;
}

/** Send one WhatsApp message and keep it in the inbox, marked clearly when it did not go out. */
export async function notify(factory: { id: string; waPhoneNumberId: string | null }, phone: string, body: string, from: string, linkType?: string, linkId?: string) {
  const sent = factory.waPhoneNumberId ? await sendWhatsAppText(factory.waPhoneNumberId, phone, body) : false;
  await db.message.create({
    data: { factoryId: factory.id, channel: "whatsapp", direction: "out", phone, senderName: from, body: sent ? body : `[not sent${factory.waPhoneNumberId ? "" : " – WhatsApp not connected"}] ${body}`, linkType, linkId },
  });
  return sent;
}

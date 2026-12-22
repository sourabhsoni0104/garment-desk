import "server-only";
import { db, logEvent, nextNumber } from "./db";
import { hasFeature } from "./features";
import { fmtDate, fmtMoney } from "./format";
import { indiaDay } from "./gst";
import { isOverdue, lateOrders, openInvoices, supplierRecords } from "./insights";
import { notify } from "./approvals";
import { millFor, onHand } from "./stock";
import { UserError } from "./input";

export const AGENTS = {
  demand: { name: "Demand", does: "Watches stock and recent use, and suggests what to reorder." },
  supplier: { name: "Supplier", does: "Scores mills and chases overdue deliveries." },
  delivery: { name: "Delivery", does: "Spots orders that will ship late." },
  receivables: { name: "Payments", does: "Drafts reminders for overdue invoices." },
} as const;
export type AgentKey = keyof typeof AGENTS;

type Draft = { agent: AgentKey; title: string; reason: string; action: "draft_po" | "whatsapp" | "none"; payload: object; dedupe: string };

/** Look at the books and write suggestions. Running this changes nothing else. */
/** What the records call for right now. */
async function currentDrafts(factoryId: string): Promise<Draft[]> {
  const factory = await db.factory.findUniqueOrThrow({ where: { id: factoryId } });
  if (!hasFeature(factory, "agents")) return [];
  const drafts: Draft[] = [];

  if (hasFeature(factory, "materials")) {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [items, stock, used, pos, mills] = await Promise.all([
      db.item.findMany({ where: { factoryId, kind: { not: "finished" } } }),
      onHand(factoryId),
      db.stockMove.groupBy({ by: ["itemId"], where: { factoryId, kind: { in: ["issue", "return"] }, createdAt: { gte: since } }, _sum: { qty: true } }),
      db.purchaseOrder.groupBy({ by: ["itemId"], where: { factoryId, itemId: { not: null }, status: { in: ["draft", "approved", "sent", "part_received"] } }, _sum: { quantity: true } }),
      db.mill.findMany({ where: { factoryId } }),
    ]);
    const usage = new Map(used.map((u) => [u.itemId, Math.max(0, -(u._sum.qty ?? 0)) / 30]));
    const onOrder = new Set(pos.map((p) => p.itemId));
    for (const i of items) {
      if (onOrder.has(i.id)) continue; // something is already coming
      const have = stock.get(i.id) ?? 0;
      const perDay = usage.get(i.id) ?? 0;
      const mill = millFor(i, mills);
      const lead = mill?.leadTimeDays ?? 14;
      // Enough to last the supplier's lead time plus a week.
      const trigger = Math.max(i.reorderLevel, perDay * (lead + 7));
      if (trigger <= 0 || have >= trigger) continue;
      const qty = Math.ceil(Math.max(trigger * 2 - have, perDay * 30));
      drafts.push({
        agent: "demand", action: "draft_po", dedupe: `demand:${i.id}`, title: `Reorder ${qty} ${i.unit} of ${i.name}`,
        reason: `${have} ${i.unit} in stock.${perDay ? ` The last 30 days used about ${perDay.toFixed(1)} ${i.unit} a day and ${mill?.name ?? "the supplier"} takes ${lead} days.` : ""}${i.reorderLevel ? ` Reorder level is ${i.reorderLevel}.` : ""}`,
        payload: { itemId: i.id, quantity: qty, millId: mill?.id ?? null },
      });
    }
  }

  for (const s of await supplierRecords(factoryId)) {
    for (const p of s.overdue) {
      drafts.push({
        agent: "supplier", action: s.mill.phone ? "whatsapp" : "none", dedupe: `po-late:${p.id}`, title: `Ask ${s.mill.name} about ${p.number}`,
        reason: `${p.fabric} was needed by ${fmtDate(p.needBy)}.${p.millStatus ? ` Mill last said: ${p.millStatus.replace("_", " ")}.` : " The mill has not confirmed it."}`,
        payload: { phone: s.mill.phone, body: `${p.number}: ${p.quantity} ${p.unit} ${p.fabric} was due on ${fmtDate(p.needBy)}. Please tell us the dispatch date.`, linkType: "purchaseOrder", linkId: p.id },
      });
    }
    if (s.score != null && s.score < 60 && s.deliveries >= 3) {
      drafts.push({ agent: "supplier", action: "none", dedupe: `score:${s.mill.id}`, title: `${s.mill.name} scores ${s.score} out of 100`, reason: `${s.late} of ${s.deliveries} deliveries late, ${s.received ? ((s.rejected / s.received) * 100).toFixed(1) : 0}% rejected. Consider a second supplier.`, payload: {} });
    }
  }

  for (const o of await lateOrders(factoryId)) {
    drafts.push({ agent: "delivery", action: "none", dedupe: `late:${o.id}:${o.days < 0 ? "late" : "soon"}`, title: `${o.number} ${o.days < 0 ? `is ${-o.days} days late` : `ships in ${o.days} days`}`, reason: `${o.packed} of ${o.qty} packed. Add capacity on the planning board, or agree a new date with ${o.buyer ?? "the buyer"}.`, payload: { href: `/app/orders/${o.id}` } });
  }

  if (hasFeature(factory, "invoicing")) {
    const buyers = new Map((await db.buyer.findMany({ where: { factoryId } })).map((b) => [b.id, b]));
    for (const i of (await openInvoices(factoryId)).filter((x) => isOverdue(x.dueDate))) {
      const phone = i.saleOrder?.buyerId ? buyers.get(i.saleOrder.buyerId)?.phone : null;
      drafts.push({
        agent: "receivables", action: phone ? "whatsapp" : "none", dedupe: `inv:${i.id}:${indiaDay().slice(0, 7)}`, title: `Remind ${i.buyerName} about ${i.number}`, reason: `${fmtMoney(i.balance)} was due on ${fmtDate(i.dueDate)}.`,
        payload: { phone, body: `Namaste. A gentle reminder: invoice ${i.number} for ${fmtMoney(i.balance)} was due on ${fmtDate(i.dueDate)}. Please share the payment details. Thank you, ${factory.name}` },
      });
    }
  }

  return drafts;
}

export async function runAgents(factoryId: string) {
  const drafts = await currentDrafts(factoryId);
  // Never repeat a suggestion that is waiting, or one that was decided in the last 7 days.
  const seen = new Set((await db.proposal.findMany({ where: { factoryId, OR: [{ status: "open" }, { decidedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }] }, select: { dedupe: true } })).map((p) => p.dedupe));
  const fresh = drafts.filter((d) => !seen.has(d.dedupe)).slice(0, 50);
  for (const d of fresh) await db.proposal.create({ data: { factoryId, ...d, payload: JSON.stringify(d.payload) } });
  // Clear suggestions whose cause has gone away.
  const still = new Set(drafts.map((d) => d.dedupe));
  const open = await db.proposal.findMany({ where: { factoryId, status: "open" } });
  await db.proposal.deleteMany({ where: { factoryId, id: { in: open.filter((p) => !still.has(p.dedupe)).map((p) => p.id) } } });
  return fresh.length;
}

/** Carry out (or dismiss) a suggestion, once. */
export async function decideProposal(factoryId: string, id: string, approve: boolean, actor: { id: string; name: string }) {
  const p = await db.proposal.findFirst({ where: { id, factoryId }, include: { factory: true } });
  if (!p) throw new UserError("Suggestion not found.");
  // The books may have moved on since this was written: never chase a paid invoice or order twice.
  const now = approve ? (await currentDrafts(factoryId)).find((d) => d.dedupe === p.dedupe) : null;
  if (approve && !now) {
    await db.proposal.deleteMany({ where: { id, factoryId, status: "open" } });
    throw new UserError("Nothing to do any more: this has been dealt with since it was suggested.");
  }
  const { count } = await db.proposal.updateMany({ where: { id, factoryId, status: "open" }, data: { status: approve ? "approved" : "dismissed", decidedBy: actor.name, decidedAt: new Date() } });
  if (!count) throw new UserError("Someone already decided this one.");
  await logEvent(factoryId, actor, approve ? "agent.approved" : "agent.dismissed", p.title);
  if (!approve) return "Dismissed.";
  const d = now!.payload as { itemId?: string; quantity?: number; millId?: string | null; phone?: string; body?: string; linkType?: string; linkId?: string };
  if (p.action === "draft_po" && d.itemId) {
    const item = await db.item.findFirst({ where: { id: d.itemId, factoryId } });
    if (!item) throw new UserError("That item no longer exists.");
    const mill = d.millId ? await db.mill.findFirst({ where: { id: d.millId, factoryId } }) : null;
    const po = await db.purchaseOrder.create({
      data: { factoryId, number: await nextNumber(factoryId, "po"), itemId: item.id, fabric: item.name.slice(0, 80), color: item.color, gsm: item.gsm, unit: item.unit, quantity: d.quantity ?? 0, rateMinor: item.rateMinor, millId: mill?.id, millName: mill?.name, source: "loom", aiNotes: `Suggested by the demand agent. ${p.reason}`.slice(0, 1000) },
    });
    return `${po.number} drafted.`;
  }
  if (p.action === "whatsapp" && d.phone && d.body) {
    const sent = await notify(p.factory, d.phone, d.body, actor.name, d.linkType, d.linkId);
    return sent ? "Message sent." : "Saved in the inbox, but not sent: WhatsApp is not connected or refused it.";
  }
  return "Noted.";
}

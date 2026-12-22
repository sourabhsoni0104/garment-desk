import "server-only";
import { db } from "./db";
import { fmtDate, fmtMoney } from "./format";
import { financialYear, indiaDay, monthRange } from "./gst";
import { readQuestion } from "./loom";
import { matchItem, supplierScore } from "./planning";
import type { Question } from "./rules";
import { onHand } from "./stock";

const DAY = 86_400_000;
const n = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });

export async function openInvoices(factoryId: string) {
  const rows = await db.invoice.findMany({ where: { factoryId, status: "issued" }, include: { payments: true, saleOrder: { select: { buyerId: true } } }, orderBy: { invoiceDate: "asc" } });
  return rows.map((i) => ({ ...i, balance: i.totalMinor - i.payments.reduce((a, p) => a + p.amountMinor, 0) })).filter((i) => i.balance > 0);
}
export async function openBills(factoryId: string) {
  const rows = await db.supplierBill.findMany({ where: { factoryId, status: "open" }, include: { payments: true, po: { select: { number: true } } }, orderBy: [{ dueDate: "asc" }] });
  return rows.map((b) => ({ ...b, total: b.taxableMinor + b.gstMinor, balance: b.taxableMinor + b.gstMinor - b.payments.reduce((a, p) => a + p.amountMinor, 0) })).filter((b) => b.balance > 0);
}
export const isOverdue = (d: Date | null) => !!d && d.toISOString().slice(0, 10) < indiaDay();

/** Money recorded in the app: receipts less supplier payments, expenses and wages. Not a bank balance. */
export async function netCash(factoryId: string) {
  const [pay, exp, wages] = await Promise.all([
    db.payment.groupBy({ by: ["direction"], where: { factoryId }, _sum: { amountMinor: true } }),
    db.expense.aggregate({ where: { factoryId }, _sum: { amountMinor: true } }),
    db.wageEntry.aggregate({ where: { factoryId, kind: { in: ["paid", "advance"] } }, _sum: { amountMinor: true } }),
  ]);
  const g = (d: string) => pay.find((p) => p.direction === d)?._sum.amountMinor ?? 0;
  return g("in") - g("out") - (exp._sum.amountMinor ?? 0) - (wages._sum.amountMinor ?? 0);
}

/** Taxable sales per India-time day from issued invoices. */
export async function salesByDay(factoryId: string, days: number) {
  const today = indiaDay();
  const from = new Date(Date.parse(today) - (days - 1) * DAY);
  const rows = await db.invoice.findMany({ where: { factoryId, status: "issued", invoiceDate: { gte: from } }, select: { invoiceDate: true, taxableMinor: true } });
  const out = Array.from({ length: days }, (_, i) => ({ day: new Date(from.getTime() + i * DAY).toISOString().slice(0, 10), minor: 0 }));
  for (const r of rows) {
    const d = out.find((x) => x.day === r.invoiceDate.toISOString().slice(0, 10));
    if (d) d.minor += r.taxableMinor;
  }
  return out;
}

export async function lateOrders(factoryId: string) {
  const orders = await db.saleOrder.findMany({ where: { factoryId, status: { in: ["approved", "in_production"] }, shipDate: { not: null } }, include: { lots: true }, orderBy: { shipDate: "asc" } });
  return orders
    .map((o) => {
      const packed = o.lots.reduce((a, l) => a + l.packed, 0);
      return { id: o.id, number: o.number, style: o.styleName, buyer: o.buyerName, shipDate: o.shipDate!, days: Math.round((o.shipDate!.getTime() - Date.parse(indiaDay())) / DAY), packed, qty: o.quantity };
    })
    .filter((o) => o.packed < o.qty && (o.days < 0 || (o.days <= 7 && o.packed < o.qty * 0.8)));
}

/** On-time, quality and price record for every supplier. */
export async function supplierRecords(factoryId: string) {
  const mills = await db.mill.findMany({ where: { factoryId }, include: { purchaseOrders: { include: { receipts: true } }, bills: { where: { status: "open" } } }, orderBy: { name: "asc" } });
  const today = indiaDay();
  return mills.map((m) => {
    const arrived = m.purchaseOrders.filter((p) => p.receipts.length);
    const waiting = m.purchaseOrders.filter((p) => ["sent", "part_received"].includes(p.status));
    const lateArrivals = arrived.filter((p) => p.needBy && p.receipts.some((r) => indiaDay(r.createdAt) > p.needBy!.toISOString().slice(0, 10))).length;
    const overdue = waiting.filter((p) => p.needBy && p.needBy.toISOString().slice(0, 10) < today);
    const overdueNew = overdue.filter((p) => !p.receipts.length).length;
    const all = arrived.flatMap((p) => p.receipts);
    const received = all.reduce((a, r) => a + r.received, 0);
    const rejected = all.reduce((a, r) => a + r.rejected, 0);
    const overRate = m.bills.filter((b) => b.flag?.includes("Rate")).length;
    const deliveries = arrived.length + overdueNew;
    const late = lateArrivals + overdueNew;
    return { mill: m, deliveries, late, received, rejected, overdue, score: supplierScore({ deliveries, late, received, rejected, overRate, bills: m.bills.length }) };
  });
}

export async function lowStock(factoryId: string) {
  const [items, stock, pos] = await Promise.all([
    db.item.findMany({ where: { factoryId, kind: { not: "finished" }, reorderLevel: { gt: 0 } }, include: { mill: true } }),
    onHand(factoryId),
    db.purchaseOrder.groupBy({ by: ["itemId"], where: { factoryId, saleOrderId: null, itemId: { not: null }, status: { in: ["draft", "approved", "sent"] } }, _sum: { quantity: true } }),
  ]);
  const coming = new Map(pos.map((p) => [p.itemId!, p._sum.quantity ?? 0]));
  return items.map((i) => ({ item: i, have: stock.get(i.id) ?? 0, coming: coming.get(i.id) ?? 0 })).filter((x) => x.have + x.coming < x.item.reorderLevel);
}

export type Answer = { kind: Question; title: string; summary: string; rows: { label: string; value: string; href?: string }[]; href?: string };

/** Which questions need an owner or manager. */
const MONEY: Question[] = ["sales", "receivables", "payables", "cash", "approvals", "suppliers"];

/** Answer from the books. The AI may choose which report fits the question; every figure is worked out here. */
export async function answer(factoryId: string, question: string, approver: boolean): Promise<Answer> {
  const kind = await readQuestion(factoryId, question);
  const none = (title: string, summary: string): Answer => ({ kind, title, summary, rows: [] });
  if (MONEY.includes(kind) && !approver) return none("Not available", "Only owners and managers can see this.");
  const today = indiaDay();

  switch (kind) {
    case "late_orders": {
      const l = await lateOrders(factoryId);
      return { kind, title: "Late or at-risk orders", summary: l.length ? `${l.length} order${l.length === 1 ? "" : "s"} late, or due within 7 days and under 80% packed.` : "No order is late, and none due within 7 days is behind.", rows: l.map((o) => ({ label: `${o.number} ${o.style}`, value: `${o.days < 0 ? `${-o.days} days late` : `${o.days} days left`}, ${n(o.packed)}/${n(o.qty)} packed`, href: `/app/orders/${o.id}` })), href: "/app/risk" };
    }
    case "sales": {
      const d = await salesByDay(factoryId, 31);
      const sum = (x: typeof d) => x.reduce((a, r) => a + r.minor, 0);
      const month = d.filter((x) => x.day.slice(0, 7) === today.slice(0, 7));
      return { kind, title: "Sales, before GST", summary: `Today ${fmtMoney(d.at(-1)!.minor)}. This month ${fmtMoney(sum(month))}.`, rows: d.slice(-7).reverse().map((x) => ({ label: fmtDate(x.day), value: fmtMoney(x.minor) })), href: "/app/money" };
    }
    case "receivables": {
      const inv = await openInvoices(factoryId);
      const by = new Map<string, number>();
      for (const i of inv) by.set(i.buyerName, (by.get(i.buyerName) ?? 0) + i.balance);
      const late = inv.filter((i) => isOverdue(i.dueDate)).reduce((a, i) => a + i.balance, 0);
      return { kind, title: "Money customers owe you", summary: `${fmtMoney(inv.reduce((a, i) => a + i.balance, 0))} outstanding, ${fmtMoney(late)} of it overdue.`, rows: [...by].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([label, v]) => ({ label, value: fmtMoney(v) })), href: "/app/money" };
    }
    case "payables": {
      const b = await openBills(factoryId);
      return { kind, title: "Money you owe suppliers", summary: `${fmtMoney(b.reduce((a, x) => a + x.balance, 0))} across ${b.length} bill${b.length === 1 ? "" : "s"}.`, rows: b.slice(0, 10).map((x) => ({ label: `${x.supplier} ${x.number}`, value: `${fmtMoney(x.balance)}${x.dueDate ? `, due ${fmtDate(x.dueDate)}` : ""}` })), href: "/app/money?tab=bills" };
    }
    case "cash": {
      const c = await netCash(factoryId);
      return { ...none("Cash movement", `${fmtMoney(c)} net of everything recorded here: money in, less supplier payments, expenses and wages. It is not your bank balance.`), href: "/app/money" };
    }
    case "production": {
      const lots = await db.lot.findMany({ where: { factoryId, stage: { not: "dispatched" } }, include: { saleOrder: true }, orderBy: { createdAt: "asc" } });
      const { start } = dayRange(today);
      const logs = await db.productionLog.groupBy({ by: ["stage"], where: { lot: { factoryId }, createdAt: { gte: start } }, _sum: { qty: true } });
      return { kind, title: "Production", summary: `${lots.length} open lots. Today: ${logs.length ? logs.map((l) => `${l.stage} ${n(l._sum.qty ?? 0)}`).join(", ") : "no counts yet"}.`, rows: lots.slice(0, 12).map((l) => ({ label: `${l.number} ${l.saleOrder.styleName}`, value: `${l.stage}, packed ${n(l.packed)}/${n(l.targetQty)}${l.onHold ? ", ON HOLD" : ""}`, href: `/app/lots/${l.id}` })), href: "/app/tower" };
    }
    case "low_stock": {
      const l = await lowStock(factoryId);
      return { kind, title: "Low stock", summary: l.length ? `${l.length} item${l.length === 1 ? " is" : "s are"} below the reorder level.` : "Nothing is below its reorder level.", rows: l.map((x) => ({ label: x.item.name, value: `${n(x.have)} ${x.item.unit}, reorder at ${n(x.item.reorderLevel)}`, href: `/app/stock/${x.item.id}` })), href: "/app/stock" };
    }
    case "stock_item": {
      const items = await db.item.findMany({ where: { factoryId } });
      const stock = await onHand(factoryId);
      const m = matchItem(question.replace(/\b(stock|how much|do we|have|left|kitna|hai|bacha|inventory|of|in)\b/gi, " "), items);
      const rows = m ? [m.item] : items.filter((i) => (stock.get(i.id) ?? 0) > 0).slice(0, 12);
      return { kind, title: m ? m.item.name : "Stock on hand", summary: m ? `${n(stock.get(m.item.id) ?? 0)} ${m.item.unit} in stock.` : "I could not tell which item you meant. Here is what is in stock.", rows: rows.map((i) => ({ label: `${i.sku} ${i.name}`, value: `${n(stock.get(i.id) ?? 0)} ${i.unit}`, href: `/app/stock/${i.id}` })), href: "/app/stock" };
    }
    case "attendance": {
      const [workers, marks] = await Promise.all([db.worker.findMany({ where: { factoryId, active: true } }), db.attendance.findMany({ where: { factoryId, day: today } })]);
      const st = new Map(marks.map((m) => [m.workerId, m.status]));
      const missing = workers.filter((w) => !["present", "half"].includes(st.get(w.id) ?? ""));
      return { kind, title: "Attendance today", summary: `${workers.length - missing.length} of ${workers.length} here.`, rows: missing.slice(0, 20).map((w) => ({ label: w.name, value: st.get(w.id) ?? "not marked" })), href: "/app/workers" };
    }
    case "approvals": {
      const [so, po] = await Promise.all([db.saleOrder.findMany({ where: { factoryId, status: "draft" }, take: 10 }), db.purchaseOrder.findMany({ where: { factoryId, status: "draft" }, take: 10 })]);
      return { kind, title: "Waiting for approval", summary: so.length + po.length ? 'On WhatsApp, reply "approve" and the number, for example "approve SO-101".' : "Nothing is waiting.", rows: [...so.map((o) => ({ label: `${o.number} ${o.buyerName ?? ""} ${o.styleName}`, value: `${n(o.quantity)} pcs`, href: `/app/orders/${o.id}` })), ...po.map((p) => ({ label: `${p.number} ${p.millName ?? "no supplier"} ${p.fabric}`, value: `${n(p.quantity)} ${p.unit}`, href: `/app/purchase-orders/${p.id}` }))], href: "/app/approvals" };
    }
    case "quality": {
      const q = await db.qcCheck.findMany({ where: { factoryId, createdAt: { gte: new Date(Date.now() - 30 * DAY) } }, include: { lot: true }, orderBy: { createdAt: "desc" } });
      const c = q.reduce((a, x) => a + x.checked, 0), r = q.reduce((a, x) => a + x.rejected, 0);
      return { kind, title: "Quality, last 30 days", summary: c ? `${((r / c) * 100).toFixed(1)}% rejected (${n(r)} of ${n(c)} checked).` : "No checks recorded.", rows: q.filter((x) => x.result === "fail").slice(0, 10).map((x) => ({ label: `${x.lot.number} ${x.stage}`, value: `${x.rejected}/${x.checked} rejected`, href: `/app/lots/${x.lotId}` })), href: "/app/quality" };
    }
    case "suppliers": {
      const s = await supplierRecords(factoryId);
      return { kind, title: "Supplier record", summary: "Score out of 100: half on time, 35% quality, 15% billed at the agreed rate.", rows: s.map((x) => ({ label: x.mill.name, value: x.score == null ? "no deliveries yet" : `${x.score}, ${x.late} of ${x.deliveries} late` })), href: "/app/agents" };
    }
    default:
      return none("I can't answer that yet", "Try: which orders are late, today's sales, pending payments, production status, low stock, how much denim is left, who is absent, what needs approval.");
  }
}

export function answerText(a: Answer) {
  return [`*${a.title}*`, a.summary, ...a.rows.slice(0, 10).map((r) => `• ${r.label}: ${r.value}`)].join("\n").slice(0, 3500);
}
/** One India-time day as UTC instants. */
export function dayRange(day: string) {
  const start = new Date(Date.parse(day) - 330 * 60_000);
  return { start, end: new Date(start.getTime() + DAY) };
}

/** Outward supplies and input credit for one month: a working summary to check a return against. */
export async function gstSummary(factoryId: string, month: string) {
  const start = new Date(`${month}-01T00:00:00Z`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  const [inv, bills] = await Promise.all([
    db.invoice.findMany({ where: { factoryId, status: "issued", invoiceDate: { gte: start, lt: end } }, orderBy: { number: "asc" } }),
    db.supplierBill.findMany({ where: { factoryId, status: "open", billDate: { gte: start, lt: end } } }),
  ]);
  const s = (k: "taxableMinor" | "cgstMinor" | "sgstMinor" | "igstMinor") => inv.reduce((a, i) => a + i[k], 0);
  return { invoices: inv, taxable: s("taxableMinor"), cgst: s("cgstMinor"), sgst: s("sgstMinor"), igst: s("igstMinor"), itc: bills.reduce((a, b) => a + b.gstMinor, 0), purchases: bills.reduce((a, b) => a + b.taxableMinor, 0) };
}
export { financialYear, monthRange };

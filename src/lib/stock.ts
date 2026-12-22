import "server-only";
import { Prisma } from "@prisma/client";
import { indiaDay } from "./gst";
import { db, logEvent, nextNumber } from "./db";
import { UserError } from "./input";
import { explode, planMaterials } from "./planning";
import { CONSUMPTION, STANDARD_TRIMS } from "./rules";

export type Tx = Prisma.TransactionClient;

/**
 * A transaction that behaves as if it ran alone. Stock checks need this: two people issuing the
 * last roll at the same moment must not both succeed. The database rejects one; it is retried.
 */
export async function exclusive<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000, maxWait: 10_000 });
    } catch (e) {
      const clash = e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2034" || e.code === "P2002");
      if (!clash || attempt >= 4) throw e;
    }
  }
}

/** Next document number, e.g. nextDoc(f, "GRN") -> GRN-101. */
export async function nextDoc(factoryId: string, kind: string, tx: Tx = db): Promise<string> {
  const c = await tx.counter.upsert({ where: { factoryId_kind: { factoryId, kind } }, create: { factoryId, kind, seq: 1 }, update: { seq: { increment: 1 } } });
  return `${kind}-${100 + c.seq}`;
}

export const round3 = (n: number) => Math.round(n * 1000) / 1000;

export async function getStore(factoryId: string, name: string, tx: Tx = db) {
  return tx.store.upsert({ where: { factoryId_name: { factoryId, name } }, create: { factoryId, name }, update: {} });
}
export const MAIN_STORE = "Main store";
export const FG_STORE = "Finished goods";

/** Stock on hand per item, optionally in one store. */
export async function onHand(factoryId: string, where: { storeId?: string; itemId?: string } = {}, tx: Tx = db): Promise<Map<string, number>> {
  const rows = await tx.stockMove.groupBy({ by: ["itemId"], where: { factoryId, ...where }, _sum: { qty: true } });
  return new Map(rows.map((r) => [r.itemId, round3(r._sum.qty ?? 0)]));
}

/** Stock per item, store and batch: what a storekeeper can actually pick. */
export async function batches(factoryId: string, itemId?: string, tx: Tx = db) {
  const rows = await tx.stockMove.groupBy({ by: ["itemId", "storeId", "batch"], where: { factoryId, itemId }, _sum: { qty: true } });
  return rows.map((r) => ({ itemId: r.itemId, storeId: r.storeId, batch: r.batch, qty: round3(r._sum.qty ?? 0) })).filter((r) => r.qty > 0.0005);
}

type MoveOut = { factoryId: string; itemId: string; storeId: string; batch: string | null; qty: number; kind: "issue" | "transfer" | "adjust" | "dispatch"; lotId?: string | null; note?: string | null; byName: string };

/** Take stock out of a batch. Refuses to go below zero. */
export async function takeOut(tx: Tx, m: MoveOut) {
  const have = await tx.stockMove.aggregate({ where: { factoryId: m.factoryId, itemId: m.itemId, storeId: m.storeId, batch: m.batch }, _sum: { qty: true } });
  const available = round3(have._sum.qty ?? 0);
  if (m.qty > available) throw new UserError(`Only ${available} available in that batch.`);
  const rate = await tx.stockMove.findFirst({ where: { factoryId: m.factoryId, itemId: m.itemId, batch: m.batch, rateMinor: { not: null } }, orderBy: { createdAt: "asc" }, select: { rateMinor: true } });
  return tx.stockMove.create({ data: { ...m, lotId: m.lotId ?? null, qty: -m.qty, rateMinor: rate?.rateMinor ?? null } });
}

/** Add packed pieces to finished stock, inside the production transaction. */
export async function postOutput(tx: Tx, lot: { id: string; number: string; factoryId: string; saleOrderId: string }, pieces: number, byName: string) {
  const so = await tx.saleOrder.findUniqueOrThrow({ where: { id: lot.saleOrderId }, include: { style: true } });
  const sku = `FG-${so.style?.code ?? so.number}`;
  const item = await tx.item.upsert({
    where: { factoryId_sku: { factoryId: lot.factoryId, sku } },
    create: { factoryId: lot.factoryId, sku, name: so.styleName, kind: "finished", unit: "pcs", color: so.color, hsn: so.style?.hsn },
    update: {},
  });
  const store = await getStore(lot.factoryId, FG_STORE, tx);
  await tx.stockMove.create({ data: { factoryId: lot.factoryId, itemId: item.id, storeId: store.id, qty: pieces, kind: "output", batch: lot.number, lotId: lot.id, byName: byName.slice(0, 80) } });
}

/** Take a lot's finished pieces out when it leaves (only what was posted: older lots have no stock rows). */
export async function dispatchOutput(tx: Tx, lot: { id: string; number: string; factoryId: string }, byName: string) {
  const rows = await tx.stockMove.groupBy({ by: ["itemId", "storeId", "batch"], where: { lotId: lot.id, kind: { in: ["output", "dispatch"] } }, _sum: { qty: true } });
  for (const r of rows) {
    const q = round3(r._sum.qty ?? 0);
    if (q > 0) await tx.stockMove.create({ data: { factoryId: lot.factoryId, itemId: r.itemId, storeId: r.storeId, batch: r.batch, qty: -q, kind: "dispatch", lotId: lot.id, byName } });
  }
}

// ------------------------------------------------------------------ Material planning

const OPEN_PO = ["draft", "approved", "sent", "part_received"];

/** What every open order still needs, after stock and purchases already on the way. Earliest ship date first. */
export async function materialPlan(factoryId: string) {
  const [orders, stock, pos, items] = await Promise.all([
    db.saleOrder.findMany({
      where: { factoryId, status: { in: ["approved", "in_production"] }, styleId: { not: null } },
      include: { style: { include: { bom: true } }, lots: { include: { stockMoves: { where: { kind: { in: ["issue", "return"] } } } } } },
      orderBy: [{ shipDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    }),
    onHand(factoryId),
    db.purchaseOrder.findMany({ where: { factoryId, itemId: { not: null }, status: { in: OPEN_PO } }, include: { receipts: true } }),
    db.item.findMany({ where: { factoryId }, include: { mill: true } }),
  ]);
  const free = new Map<string, number>();
  const own = new Map<string, Map<string, number>>();
  const openIds = new Set(orders.map((o) => o.id));
  for (const p of pos) {
    const due = Math.max(0, p.quantity - p.receipts.reduce((a, r) => a + r.received - r.rejected, 0));
    if (p.saleOrderId && openIds.has(p.saleOrderId)) {
      const m = own.get(p.saleOrderId) ?? new Map<string, number>();
      m.set(p.itemId!, (m.get(p.itemId!) ?? 0) + due);
      own.set(p.saleOrderId, m);
    } else free.set(p.itemId!, (free.get(p.itemId!) ?? 0) + due);
  }
  const byId = new Map(items.map((i) => [i.id, i]));
  // Buttons and cones are bought whole; fabric is not.
  const whole = (id: string, n: number) => (["pcs", "cone"].includes(byId.get(id)?.unit ?? "") ? Math.ceil(n) : n);
  const planned = planMaterials(
    orders.map((o) => {
      const issued = new Map<string, number>();
      for (const l of o.lots) for (const m of l.stockMoves) issued.set(m.itemId, (issued.get(m.itemId) ?? 0) - m.qty);
      return { id: o.id, need: new Map([...explode(o.quantity, o.style!.bom)].map(([k, n]) => [k, whole(k, n)])), issued, ownIncoming: own.get(o.id) ?? new Map() };
    }),
    stock,
    free,
  );
  return planned.map((p, i) => ({ order: orders[i], lines: p.lines.map((l) => ({ ...l, item: byId.get(l.itemId)! })).filter((l) => l.item) }));
}

type MillRow = { id: string; name: string; fabrics: string | null; defaultRateMinor: number | null };
/** The supplier saved on the item, or a mill whose list names this material. Never a guess. */
export function millFor<M extends MillRow>(item: { millId: string | null; name: string; kind: string }, mills: M[]): M | null {
  const saved = mills.find((m) => m.id === item.millId);
  if (saved) return saved;
  const name = item.name.toLowerCase();
  return mills.find((m) => (m.fabrics ?? "").toLowerCase().split(",").map((x) => x.trim()).some((f) => f && (name.includes(f) || item.kind === f))) ?? null;
}

/** Draft one PO per missing material, for one order or all of them. Drafts only: a person approves each. */
export async function draftShortages(factoryId: string, actor: { id?: string; name?: string } | string | null, orderId?: string) {
  const [plan, mills] = await Promise.all([materialPlan(factoryId), db.mill.findMany({ where: { factoryId } })]);
  const made: { id: string; number: string }[] = [];
  for (const { order, lines } of plan) {
    if (orderId && order.id !== orderId) continue;
    for (const l of lines.filter((x) => x.short > 0)) {
      const mill = millFor(l.item, mills);
      const quantity = l.item.unit === "m" || l.item.unit === "kg" ? Math.ceil(l.short * 10) / 10 : Math.ceil(l.short);
      const po = await db.purchaseOrder.create({
        data: {
          factoryId, number: await nextNumber(factoryId, "po"), saleOrderId: order.id, itemId: l.item.id,
          millId: mill?.id ?? null, millName: mill?.name ?? null, fabric: l.item.name.slice(0, 80), color: l.item.color, gsm: l.item.gsm,
          quantity, unit: l.item.unit, rateMinor: l.item.rateMinor ?? (l.item.kind === "fabric" ? mill?.defaultRateMinor : null) ?? null,
          needBy: order.shipDate ? new Date(Math.max(new Date(indiaDay()).getTime(), order.shipDate.getTime() - 25 * 86_400_000)) : null,
          source: "loom",
          aiNotes: `Worked out from the bill of materials: ${order.number} needs ${round3(l.need)} ${l.item.unit}, stock covers ${round3(l.fromStock)}, already on order ${round3(l.fromIncoming)}.${mill ? "" : " Choose a supplier."}`,
        },
      });
      made.push({ id: po.id, number: po.number });
    }
  }
  if (made.length) await logEvent(factoryId, actor, "po.drafted", `${made.map((m) => m.number).join(", ")} from material planning`);
  return made;
}

const slug = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24);

/** Find a catalogue item by SKU or create it. */
export async function ensureItem(factoryId: string, d: { sku: string; name: string; kind: string; unit: string; color?: string | null }) {
  return db.item.upsert({ where: { factoryId_sku: { factoryId, sku: d.sku } }, create: { factoryId, ...d }, update: {} });
}
export function fabricSku(fabric: string, color: string | null, unit: string) {
  return `FAB-${slug([fabric, color].filter(Boolean).join(" ")) || "FABRIC"}-${unit.toUpperCase()}`;
}

/**
 * Link an order to a style. Uses the style with the same name when there is one; otherwise makes a
 * starting bill of materials (fabric, thread, trims, packing) from standard norms for the garment.
 */
export async function ensureStyle(factoryId: string, orderId: string) {
  const so = await db.saleOrder.findFirst({ where: { id: orderId, factoryId } });
  if (!so) return null;
  if (so.styleId) return so.styleId;
  const styles = await db.style.findMany({ where: { factoryId }, select: { id: true, name: true, code: true } });
  const wanted = so.styleName.trim().toLowerCase();
  let id = styles.find((s) => s.name.toLowerCase() === wanted || s.code.toLowerCase() === wanted)?.id;
  if (!id) {
    const hint = `${so.garmentType ?? ""} ${so.styleName}`.toLowerCase();
    const key = /t-?shirt|tee|polo/.test(hint) ? "t-shirt" : Object.keys(CONSUMPTION).find((k) => hint.includes(k));
    if (!key || !so.fabric) return null; // not enough to go on: a person sets up the style
    const [per, unit] = CONSUMPTION[key];
    const factory = await db.factory.findUniqueOrThrow({ where: { id: factoryId } });
    const lines = [{ item: await ensureItem(factoryId, { sku: fabricSku(so.fabric, so.color, unit), name: [so.color, so.fabric].filter(Boolean).join(" "), kind: "fabric", unit, color: so.color }), qtyPer: per, wastagePct: factory.wastagePct }];
    for (const t of STANDARD_TRIMS[key] ?? []) {
      const coloured = t.kind === "thread" && so.color;
      const item = await ensureItem(factoryId, { sku: coloured ? `${t.sku}-${slug(so.color!)}` : t.sku, name: coloured ? `${so.color} ${t.name.toLowerCase()}` : t.name, kind: t.kind, unit: t.unit, color: coloured ? so.color : null });
      lines.push({ item, qtyPer: t.qtyPer, wastagePct: 3 });
    }
    const style = await db.style.create({
      data: { factoryId, code: await nextDoc(factoryId, "ST"), name: so.styleName, garmentType: key, bom: { create: lines.map((l) => ({ itemId: l.item.id, qtyPer: l.qtyPer, wastagePct: l.wastagePct })) } },
    });
    id = style.id;
    await logEvent(factoryId, "Material planner", "style.created", `${style.code} ${style.name}, standard bill of materials`);
  }
  await db.saleOrder.update({ where: { id: so.id }, data: { styleId: id } });
  return id;
}

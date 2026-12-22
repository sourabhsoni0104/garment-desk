import "server-only";
import { db } from "./db";
import { dispatchOutput, postOutput } from "./stock";

export const STAGES = ["cutting", "stitching", "finishing", "packing"] as const;
export type Stage = (typeof STAGES)[number];
const FIELD: Record<Stage, "cut" | "stitched" | "finished" | "packed"> = {
  cutting: "cut",
  stitching: "stitched",
  finishing: "finished",
  packing: "packed",
};

type LotCounts = { targetQty: number; cut: number; stitched: number; finished: number; packed: number; stage: string };

/** The earliest stage that is not complete yet. */
export function currentStage(l: LotCounts): string {
  if (l.stage === "dispatched") return "dispatched";
  if (l.cut < l.targetQty) return "cutting";
  if (l.stitched < l.targetQty) return "stitching";
  if (l.finished < l.targetQty) return "finishing";
  if (l.packed < l.targetQty) return "packing";
  return "packed";
}

/**
 * Add completed pieces at a stage (capped at the lot target) and log it.
 * Uses an atomic increment inside a transaction so two simultaneous updates
 * (e.g. two supervisors on WhatsApp) never overwrite each other.
 */
export async function applyProduction(opts: {
  factoryId: string;
  lotNumber?: string;
  lotId?: string;
  stage: Stage;
  qty: number;
  byName: string;
  source: "app" | "whatsapp";
  note?: string;
  /** Pieces made by a named worker (piece-rate pay). Cannot run ahead of the stage before. */
  workerId?: string;
}) {
  const qty = Math.round(opts.qty);
  if (!Number.isFinite(qty) || qty <= 0 || qty > 100_000) return { ok: false as const, error: "Quantity must be between 1 and 100000" };
  const field = FIELD[opts.stage];

  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findFirst({
      where: { factoryId: opts.factoryId, ...(opts.lotId ? { id: opts.lotId } : { number: (opts.lotNumber ?? "").toUpperCase() }) },
    });
    if (!lot) return { ok: false as const, error: `Lot ${opts.lotNumber ?? ""} not found` };
    if (lot.stage === "dispatched") return { ok: false as const, error: `${lot.number} is already dispatched` };

    if (opts.workerId) {
      // A worker's own count is money, so it must be backed by pieces the previous stage has passed on.
      const i = STAGES.indexOf(opts.stage);
      const ready = i === 0 ? lot.targetQty : lot[FIELD[STAGES[i - 1]]];
      const open = ready - lot[field];
      if (qty > open) return { ok: false as const, error: `${lot.number} has only ${Math.max(0, open)} pieces ready for ${opts.stage}` };
    }

    const bumped = await tx.lot.update({ where: { id: lot.id }, data: { [field]: { increment: qty } } });
    const before = bumped[field] - qty;
    const capped = Math.min(bumped.targetQty, bumped[field]);
    const saved = await tx.lot.update({
      where: { id: lot.id },
      data: { [field]: capped, stage: currentStage({ ...bumped, [field]: capped }) },
    });
    const added = Math.max(0, capped - before);
    await tx.productionLog.create({
      data: { lotId: lot.id, stage: opts.stage, qty: added, byName: opts.byName.slice(0, 80), source: opts.source, note: opts.note?.slice(0, 200), workerId: opts.workerId },
    });
    if (added > 0) {
      // Fill this stage's job cards, oldest first.
      let left = added;
      for (const c of await tx.jobCard.findMany({ where: { lotId: lot.id, stage: opts.stage }, orderBy: [{ startDay: "asc" }, { number: "asc" }] })) {
        const n = Math.min(left, c.qty - c.done);
        if (n > 0) await tx.jobCard.update({ where: { id: c.id }, data: { done: { increment: n } } });
        left -= Math.max(0, n);
        if (left <= 0) break;
      }
      if (opts.stage === "packing") await postOutput(tx, lot, added, opts.byName);
    }
    return { ok: true as const, lot: saved, added, capped: added < qty };
  });
}

/** Send a finished lot out: closes the lot, takes it from stock, records the shipment, closes the order when nothing is left. */
export async function shipLot(factoryId: string, lotId: string, byName: string, transport: { carrier?: string | null; vehicle?: string | null; lrNumber?: string | null; cartons?: number } = {}) {
  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findFirst({ where: { id: lotId, factoryId }, include: { saleOrder: true } });
    if (!lot) return { ok: false as const, error: "Lot not found" };
    if (lot.packed < lot.targetQty) return { ok: false as const, error: "Pack the whole lot before dispatch." };
    if (lot.onHold) return { ok: false as const, error: "This lot failed a quality check and is on hold. Release it first." };
    const { count } = await tx.lot.updateMany({ where: { id: lot.id, stage: { not: "dispatched" } }, data: { stage: "dispatched" } });
    if (!count) return { ok: false as const, error: `${lot.number} is already dispatched` };
    await dispatchOutput(tx, lot, byName);
    const c = await tx.counter.upsert({ where: { factoryId_kind: { factoryId, kind: "SH" } }, create: { factoryId, kind: "SH", seq: 1 }, update: { seq: { increment: 1 } } });
    const shipment = await tx.shipment.create({ data: { factoryId, number: `SH-${100 + c.seq}`, saleOrderId: lot.saleOrderId, qty: lot.targetQty, ...transport } });
    const [open, planned] = await Promise.all([
      tx.lot.count({ where: { saleOrderId: lot.saleOrderId, stage: { not: "dispatched" } } }),
      tx.lot.aggregate({ where: { saleOrderId: lot.saleOrderId }, _sum: { targetQty: true } }),
    ]);
    // Only close the order once every piece ordered has been put into a lot and sent.
    if (open === 0 && (planned._sum.targetQty ?? 0) >= lot.saleOrder.quantity) {
      await tx.saleOrder.update({ where: { id: lot.saleOrderId }, data: { status: "dispatched" } });
      await tx.milestone.updateMany({ where: { saleOrderId: lot.saleOrderId, name: "Dispatch", doneAt: null }, data: { doneAt: new Date() } });
    }
    return { ok: true as const, lot, shipment };
  });
}

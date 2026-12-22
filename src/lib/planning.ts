/** Planning arithmetic: material needs, capacity, sampling, wages. Pure functions, no database. */

const round3 = (n: number) => Math.round(n * 1000) / 1000;

// ------------------------------------------------------------------ Materials

export type BomInput = { itemId: string; qtyPer: number; wastagePct: number };

/** Material needed to make `pieces`, wastage included. */
export function explode(pieces: number, bom: BomInput[]): Map<string, number> {
  const need = new Map<string, number>();
  for (const b of bom) need.set(b.itemId, round3((need.get(b.itemId) ?? 0) + pieces * b.qtyPer * (1 + b.wastagePct / 100)));
  return need;
}

/**
 * Share stock and incoming purchases between orders, earliest ship date first, so the same metre of
 * fabric is never promised twice. Material already issued to an order counts towards that order.
 */
export function planMaterials(
  orders: { id: string; need: Map<string, number>; issued: Map<string, number>; ownIncoming: Map<string, number> }[],
  onHand: Map<string, number>,
  freeIncoming: Map<string, number>,
) {
  const stock = new Map(onHand);
  const free = new Map(freeIncoming);
  return orders.map((o) => {
    const lines = [...o.need].map(([itemId, need]) => {
      let left = Math.max(0, round3(need - (o.issued.get(itemId) ?? 0)));
      const take = (from: Map<string, number>) => {
        const got = Math.min(left, Math.max(0, from.get(itemId) ?? 0));
        from.set(itemId, round3((from.get(itemId) ?? 0) - got));
        left = round3(left - got);
        return got;
      };
      const fromStock = take(stock);
      const own = Math.min(left, o.ownIncoming.get(itemId) ?? 0);
      left = round3(left - own);
      // Anything bought for this order beyond its own need is left out; it is that order's safety margin.
      const fromIncoming = round3(own + take(free));
      return { itemId, need, issued: o.issued.get(itemId) ?? 0, fromStock, fromIncoming, short: left };
    });
    return { id: o.id, lines };
  });
}

/** Cost per piece: materials with wastage, plus labour and overhead. */
export function costPerPiece(bom: (BomInput & { rateMinor: number | null })[], labourMinor: number, overheadMinor: number, marginPct: number) {
  const material = Math.round(bom.reduce((a, b) => a + b.qtyPer * (1 + b.wastagePct / 100) * (b.rateMinor ?? 0), 0));
  const cost = material + labourMinor + overheadMinor;
  return { material, cost, price: Math.round(cost * (1 + marginPct / 100)), missingRates: bom.filter((b) => b.rateMinor == null).length };
}

// ------------------------------------------------------------------ Capacity

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
/** Sunday is the weekly off. */
export const isWorkday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() !== 0;
export function nextWorkday(day: string): string {
  while (!isWorkday(day)) day = addDays(day, 1);
  return day;
}
export function workdays(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 400; d = addDays(d, 1)) if (isWorkday(d)) out.push(d);
  return out;
}

export type Centre = { id: string; capacityPerDay: number; freeFrom: string };

/**
 * Split one operation across the work centres that can do it so they all finish together:
 * always give the next piece-day to whichever centre would finish it soonest.
 */
export function balance(qty: number, centres: Centre[], notBefore: string): { workCenterId: string; qty: number; startDay: string; endDay: string }[] {
  const usable = centres.filter((c) => c.capacityPerDay > 0);
  if (!usable.length || qty <= 0) return [];
  const state = usable.map((c) => {
    const start = nextWorkday(c.freeFrom > notBefore ? c.freeFrom : notBefore);
    return { c, start, next: start, end: start, qty: 0 };
  });
  let left = qty;
  while (left > 0) {
    state.sort((a, b) => (a.next < b.next ? -1 : a.next > b.next ? 1 : b.c.capacityPerDay - a.c.capacityPerDay));
    const s = state[0];
    const n = Math.min(left, s.c.capacityPerDay);
    s.qty += n;
    s.end = s.next;
    s.next = nextWorkday(addDays(s.next, 1));
    left -= n;
  }
  return state.filter((s) => s.qty > 0).map((s) => ({ workCenterId: s.c.id, qty: s.qty, startDay: s.start, endDay: s.end }));
}

/** Backward-scheduled order calendar. Steps that would fall in the past are due today. */
export function orderCalendar(shipDay: string, today: string): { name: string; day: string }[] {
  const steps: [string, number][] = [
    ["Fabric and trims ordered", 40], ["Fit sample approved", 35], ["Materials in house", 25], ["Pre-production sample approved", 22],
    ["Cutting starts", 20], ["Stitching starts", 17], ["Finishing starts", 8], ["Final inspection", 3], ["Dispatch", 0],
  ];
  return steps.map(([name, before]) => {
    const d = addDays(shipDay, -before);
    return { name, day: d < today && name !== "Dispatch" ? today : d };
  });
}

// ------------------------------------------------------------------ Quality

/** ISO 2859-1 single sampling, general level II, normal inspection, AQL 2.5: [lot size up to, sample, accept]. */
const AQL25: [number, number, number][] = [
  [8, 5, 0], [15, 5, 0], [25, 5, 0], [50, 5, 0], [90, 20, 1], [150, 20, 1], [280, 32, 2], [500, 50, 3], [1200, 80, 5],
  [3200, 125, 7], [10_000, 200, 10], [35_000, 315, 14], [150_000, 500, 21], [Infinity, 500, 21],
];
/** How many pieces to check and how many defective pieces still pass. */
export function aqlPlan(lotSize: number) {
  const [, sample, accept] = AQL25.find(([max]) => lotSize <= max)!;
  return { sample: Math.min(sample, lotSize), accept };
}

// ------------------------------------------------------------------ Wages

export type PayInput = {
  wageType: string;
  wageMinor: number;
  attendance: { status: string; overtimeHours: number }[];
  pieces: number;
  entries: { kind: string; amountMinor: number }[];
  workingDays: number;
};
/** Month's pay. Overtime is paid at twice the hourly rate of an 8-hour day (piece-rate workers earn it through pieces). */
export function monthlyPay(p: PayInput) {
  const days = p.attendance.reduce((a, d) => a + (d.status === "present" ? 1 : d.status === "half" ? 0.5 : 0), 0);
  const paidLeave = p.wageType === "monthly" ? p.attendance.filter((d) => d.status === "leave").length : 0;
  const perDay = p.wageType === "monthly" ? p.wageMinor / Math.max(1, p.workingDays) : p.wageType === "daily" ? p.wageMinor : 0;
  const base = p.wageType === "piece" ? p.pieces * p.wageMinor : p.wageType === "monthly" ? Math.min(p.wageMinor, perDay * (days + paidLeave)) : perDay * days;
  const overtimeHours = p.attendance.reduce((a, d) => a + d.overtimeHours, 0);
  const overtime = (perDay / 8) * 2 * overtimeHours;
  const sum = (k: string) => p.entries.filter((e) => e.kind === k).reduce((a, e) => a + e.amountMinor, 0);
  const gross = Math.round(base + overtime) + sum("bonus");
  const net = gross - sum("advance") - sum("deduction");
  return { days, pieces: p.pieces, overtimeHours, base: Math.round(base), overtime: Math.round(overtime), bonus: sum("bonus"), advance: sum("advance"), deduction: sum("deduction"), gross, net, paid: sum("paid"), due: net - sum("paid") };
}

// ------------------------------------------------------------------ Suppliers and matching

/** 0 (worst) to 100 (best). Null until there is a delivery to judge. */
export function supplierScore(s: { deliveries: number; late: number; received: number; rejected: number; overRate: number; bills: number }) {
  if (!s.deliveries) return null;
  const onTime = 1 - s.late / s.deliveries;
  const quality = s.received ? 1 - Math.min(1, (s.rejected / s.received) * 5) : 1; // 20% rejected scores zero
  const price = s.bills ? 1 - s.overRate / s.bills : 1;
  return Math.round(100 * (0.5 * onTime + 0.35 * quality + 0.15 * price));
}

const STOP = new Set(["the", "a", "an", "of", "for", "and", "new", "number", "no", "style", "fabric", "quality", "wala", "wali"]);
const ALIAS: Record<string, string> = { zippers: "zip", zipper: "zip", zips: "zip", buttons: "button", threads: "thread", dhaga: "thread", kapda: "fabric", labels: "label", cartons: "carton" };
const tokens = (s: string) =>
  s.toLowerCase().replace(/(\d+)\s*oz\b|(\d+)\s*ounce\b/g, "$1$2oz").split(/[^a-z0-9]+/).filter((t) => t && !STOP.has(t)).map((t) => ALIAS[t] ?? t);

/** Match free text to the catalogue. Score is the share of meaningful words that agree, 0 to 1. */
export function matchItem<T extends { sku: string; name: string; color: string | null }>(text: string, items: T[]): { item: T; score: number } | null {
  const q = new Set(tokens(text));
  if (!q.size) return null;
  let best: { item: T; score: number } | null = null;
  for (const item of items) {
    if (text.toLowerCase().includes(item.sku.toLowerCase())) return { item, score: 1 };
    const t = new Set(tokens(`${item.name} ${item.color ?? ""}`));
    let hit = 0;
    for (const w of q) if (t.has(w)) hit++;
    const score = hit ? (hit / q.size) * 0.7 + (hit / t.size) * 0.3 : 0;
    if (score > (best?.score ?? 0)) best = { item, score };
  }
  return best && best.score >= 0.4 ? best : null;
}

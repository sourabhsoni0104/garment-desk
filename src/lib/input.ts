/** Reading form fields safely: trimmed, length-capped, numbers non-negative and bounded. */

/** A mistake the person can fix. Its message is shown to them; any other error is not. */
export class UserError extends Error {}

export const str = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
export const optStr = (f: FormData, k: string, max = 200) => str(f, k, max) || null;
/** "reorderLevel" -> "Reorder level", for messages. */
const named = (k: string) => { const t = k.replace(/(Pct|Minor|Id)$/, "").replace(/([A-Z])/g, " $1").toLowerCase(); return t[0].toUpperCase() + t.slice(1); };
export function optNum(f: FormData, k: string, max = 10_000_000): number | null {
  const v = str(f, k, 30);
  if (!v) return null;
  const n = Number(v.replace(/,/g, ""));
  if (!Number.isFinite(n)) throw new UserError(`${named(k)} must be a number.`);
  if (n < 0) throw new UserError(`${named(k)} cannot be negative.`);
  if (n > max) throw new UserError(`${named(k)} is too large.`);
  return n;
}
export function needNum(f: FormData, k: string, label: string, max?: number): number {
  const n = optNum(f, k, max);
  if (!n) throw new UserError(`Enter ${label}.`);
  return n;
}
export function need(f: FormData, k: string, label: string, max = 200): string {
  const v = str(f, k, max);
  if (!v) throw new UserError(`Enter ${label}.`);
  return v;
}
export const optDate = (f: FormData, k: string) => {
  const v = str(f, k, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
export function oneOf<T extends string>(f: FormData, k: string, allowed: readonly T[], fallback?: T): T {
  const v = str(f, k, 40) as T;
  if (allowed.includes(v)) return v;
  if (fallback !== undefined) return fallback;
  throw new UserError(`Choose the ${named(k).toLowerCase()}.`);
}

export type ActionResult = { ok?: string; error?: string } | null;
/** Runs an action and turns a UserError into a message beside the form. Redirects and real faults pass through. */
export async function result(fn: () => Promise<string | void>): Promise<ActionResult> {
  try {
    return { ok: (await fn()) || "Saved." };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

export const BRAND = process.env.NEXT_PUBLIC_APP_NAME || "Garment Desk";

export type SizeRow = { size: string; qty: number };

export function parseSizes(json: string | null | undefined): SizeRow[] {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v.filter((r) => r && typeof r.size === "string").map((r) => ({ size: r.size, qty: Number(r.qty) || 0 })) : [];
  } catch {
    return [];
  }
}

/** "S:120 M:160" or "S 120, M 160" -> rows */
export function sizesFromText(text: string): SizeRow[] {
  const rows: SizeRow[] = [];
  for (const m of text.matchAll(/([A-Za-z0-9]+)\s*[:=\s-]\s*(\d+)/g)) rows.push({ size: m[1].toUpperCase(), qty: Number(m[2]) });
  return rows;
}
export function sizesToText(rows: SizeRow[]) {
  return rows.map((r) => `${r.size}:${r.qty}`).join(" ");
}

export function fmtDate(d: Date | string | null | undefined) {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
export function isoDate(d: Date | null | undefined) {
  return d ? d.toISOString().slice(0, 10) : "";
}
/** Rupees (or other major unit) -> integer minor units (paise). Rejects negatives and absurd values. */
export function toMinor(major: number | null | undefined): number | null {
  if (major == null || !Number.isFinite(major) || major < 0 || major > 100_000_000) return null;
  return Math.round(major * 100);
}
/** Minor units -> major units for display / form inputs. */
export function fromMinor(minor: number | null | undefined): number | null {
  return minor == null ? null : minor / 100;
}
/** Format an amount given in minor units (paise). */
export function fmtMoney(minor: number | null | undefined, currency = "INR") {
  if (minor == null) return "—";
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}
export function daysUntil(d: Date | null | undefined) {
  if (!d) return null;
  return Math.round((d.getTime() - Date.now()) / 86400000);
}
export function timeAgo(d: Date) {
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const STATUS_STYLE: Record<string, string> = {
  draft: "bg-warn-bg text-warn",
  approved: "bg-info-bg text-info",
  sent: "bg-info-bg text-info",
  in_production: "bg-plum-bg text-plum",
  received: "bg-ok-bg text-ok",
  part_received: "bg-aqua-bg text-aqua",
  dispatched: "bg-ok-bg text-ok",
  cancelled: "bg-raised text-muted",
  cutting: "bg-brand-mist text-link",
  stitching: "bg-brand-mist text-link",
  finishing: "bg-brand-mist text-link",
  packing: "bg-brand-mist text-link",
  packed: "bg-ok-bg text-ok",
  high: "bg-danger-bg text-danger",
  medium: "bg-warn-bg text-warn",
  low: "bg-raised text-ink",
};

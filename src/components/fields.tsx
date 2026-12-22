import Link from "next/link";

type Common = { label: string; name: string; hint?: string; wide?: boolean };

/** A labelled input. The label wraps the control, so ids never clash when a form repeats. */
export function Field({ label, name, hint, wide, className = "", ...rest }: Common & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={`block min-w-0 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="label">{label}</span>
      <input name={name} step={rest.type === "number" ? "any" : undefined} min={rest.type === "number" ? 0 : undefined} className={`input ${rest.type === "number" || rest.type === "date" ? "num" : ""} ${className}`} {...rest} />
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}
export function Area({ label, name, hint, ...rest }: Common & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <label className="block min-w-0 sm:col-span-2">
      <span className="label">{label}</span>
      <textarea name={name} rows={3} className="input" {...rest} />
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}
export type Option = { value: string; label: string };
export function Pick({ label, name, options, empty, hint, wide, ...rest }: Common & { options: Option[]; empty?: string } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className={`block min-w-0 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="label">{label}</span>
      <select name={name} className="input" {...rest}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

/** A plain table that scrolls sideways on phones. Columns listed in `right` hold figures. */
export function Table({ head, rows, right = [], empty }: { head: string[]; rows: React.ReactNode[][]; right?: number[]; empty: string }) {
  if (!rows.length) return <p className="p-5 text-sm text-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto ">
      <table className="w-full [&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5 [&_tr:first-child>.td]:border-t-0">
        <thead className="border-b border-line bg-raised/50"><tr>{head.map((h, i) => <th key={i} scope="col" className={`th whitespace-nowrap ${right.includes(i) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={`td align-top ${typeof c === "string" && c.length <= 11 ? "whitespace-nowrap" : ""} ${right.includes(j) ? "num whitespace-nowrap text-right" : ""}`}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Tabs({ base, tabs, current }: { base: string; tabs: Option[]; current: string }) {
  return (
    <nav aria-label="Sections" className="mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line print:hidden">
      {tabs.map((t) => (
        <Link key={t.value} href={`${base}?tab=${t.value}`} aria-current={t.value === current ? "page" : undefined} className={`-mb-px shrink-0 border-b-2 px-3 py-3 text-sm font-medium ${t.value === current ? "border-brand text-ink" : "border-transparent text-muted hover:border-line hover:text-ink"}`}>{t.label}</Link>
      ))}
    </nav>
  );
}
export const Pill = ({ tone, children }: { tone: "ok" | "warn" | "danger" | "info" | "plain"; children: React.ReactNode }) => (
  <span className={`pill normal-case ${{ ok: "bg-ok-bg text-ok", warn: "bg-warn-bg text-warn", danger: "bg-danger-bg text-danger", info: "bg-info-bg text-info", plain: "bg-raised text-muted" }[tone]}`}>{children}</span>
);
export const qty = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 3 });
export const words = (s: string) => { const t = s.replace(/_/g, " "); return t[0].toUpperCase() + t.slice(1); };

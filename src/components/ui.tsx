import Link from "next/link";
import { BRAND, STATUS_STYLE } from "@/lib/format";

/** The mark: a plain weave, two warp threads crossing two weft threads, on the theme's brand colour. */
export function LogoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect width="24" height="24" rx="5" fill="var(--c-brand)" />
      <g fill="var(--c-on-brand)">
        <rect x="4" y="7" width="16" height="3" opacity="0.55" />
        <rect x="4" y="14" width="16" height="3" opacity="0.55" />
        <rect x="7" y="4" width="3" height="16" />
        <rect x="14" y="4" width="3" height="16" />
      </g>
      <g fill="var(--c-brand)">
        <rect x="13" y="7" width="5" height="3" />
        <rect x="6" y="14" width="5" height="3" />
      </g>
      <g fill="var(--c-on-brand)" opacity="0.55">
        <rect x="13" y="7" width="5" height="3" />
        <rect x="6" y="14" width="5" height="3" />
      </g>
    </svg>
  );
}

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 font-display font-semibold text-ink ${className}`}>
      <LogoMark />
      {BRAND}
    </span>
  );
}

export function Status({ value }: { value: string }) {
  return <span className={`pill ${STATUS_STYLE[value] ?? "bg-raised text-ink"}`}>{value.replace(/_/g, " ")}</span>;
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-[28px] font-semibold leading-[1.1] sm:text-[32px]">{title}</h1>
        {subtitle && <p className="mt-2 max-w-2xl text-[15px] text-muted">{subtitle}</p>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export function Empty({ title, body, href, cta }: { title: string; body: string; href?: string; cta?: string }) {
  return (
    <div className="card px-6 py-12 text-center">
      <LogoMark className="mx-auto mb-4 h-10 w-10 opacity-90" />
      <p className="text-lg font-semibold tracking-tight">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted">{body}</p>
      {href && cta && (
        <Link href={href} className="btn mt-4">
          {cta}
        </Link>
      )}
    </div>
  );
}

/** Money with the paise set quieter, so the rupees are what you read. */
export function Figure({ value }: { value: string | number }) {
  const m = typeof value === "string" ? value.match(/^(.*\d)(\.\d{2})$/) : null;
  return m ? <>{m[1]}<span className="text-[0.62em] font-medium text-muted">{m[2]}</span></> : <>{value}</>;
}

export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="min-w-0 p-4 sm:p-5">
      <p className="text-[13px] font-medium text-muted">{label}</p>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <span className="num text-[22px] font-semibold leading-none tracking-[-0.03em] sm:text-[28px]"><Figure value={value} /></span>
        {hint && <span className="text-[13px] text-muted">{hint}</span>}
      </p>
    </div>
  );
}

/** Several numbers in one panel, divided by hairlines. */
export function StatBar({ children }: { children: React.ReactNode }) {
  return <div className="panel grid grid-cols-2 overflow-hidden lg:grid-cols-4 [&>*]:border-line [&>*:nth-child(even)]:border-l [&>*:nth-child(n+3)]:border-t lg:[&>*:nth-child(n+2)]:border-l lg:[&>*:nth-child(n+3)]:border-t-0">{children}</div>;
}

export function EngineBadge({ notes }: { notes: string | null }) {
  if (!notes) return null;
  const ai = notes.startsWith("Drafted by AI");
  return (
    <div className={`rounded-xl px-3 py-2 text-xs ${ai ? "bg-brand-mist text-ink" : "bg-warn-bg text-warn"}`}>
      <span className="font-semibold">{ai ? "AI draft" : "Offline rules"}:</span> {notes}
    </div>
  );
}

/** "Orders / SO-103": where this screen sits, with a way back. */
export function Crumbs({ items }: { items: { href?: string; label: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap items-center gap-2 text-[13px] text-muted">
      {items.map((c, i) => (
        <span key={c.label} className="flex items-center gap-1.5">
          {i > 0 && <span aria-hidden="true">/</span>}
          {c.href ? <Link href={c.href} className="hover:text-ink hover:underline">{c.label}</Link> : <span className="text-ink">{c.label}</span>}
        </span>
      ))}
    </nav>
  );
}

/** Days until a date. Red when under a week or already late. */
export function DaysLeft({ date, done = false }: { date: Date | null | undefined; done?: boolean }) {
  if (!date || done) return null;
  const days = Math.round((date.getTime() - Date.now()) / 86_400_000);
  const text = days < 0 ? `${-days} ${days === -1 ? "day" : "days"} late` : days === 0 ? "Due today" : `${days} ${days === 1 ? "day" : "days"} left`;
  return <span className={`pill num shrink-0 normal-case ${days < 7 ? "bg-danger-bg text-danger" : "bg-raised text-muted"}`}>{text}</span>;
}

/** A panel with a title row. `action` sits on the right of the title. */
export function Panel({ title, action, children, className = "" }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Where a document is in its life: each step done, current or still to come. */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="mb-7 flex items-center gap-2.5 overflow-x-auto pb-1 text-[13px]">
      {steps.map((s, i) => {
        const state = i < current ? "done" : i === current ? "current" : "todo";
        return (
          <li key={s} className="flex shrink-0 items-center gap-2" aria-current={state === "current" ? "step" : undefined}>
            {i > 0 && <span className={`h-px w-6 sm:w-10 ${i <= current ? "bg-brand" : "bg-line"}`} aria-hidden="true" />}
            <span
              className={`grid h-6 w-6 place-items-center rounded-full text-xs font-semibold ${
                state === "done" ? "bg-brand text-on-brand" : state === "current" ? "border-2 border-brand text-link" : "border border-line text-muted"
              }`}
              aria-hidden="true"
            >
              {state === "done" ? "✓" : i + 1}
            </span>
            <span className={state === "todo" ? "text-muted" : "font-medium text-ink"}>{s}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A message bar for the one thing that needs attention on this screen. */
export function Notice({ tone = "info", title, children, actions }: { tone?: "warn" | "ok" | "info" | "danger"; title: string; children?: React.ReactNode; actions?: React.ReactNode }) {
  const tones = { warn: "border-warn/40 bg-warn-bg", ok: "border-ok/40 bg-ok-bg", info: "border-line bg-surface", danger: "border-danger/40 bg-danger-bg" };
  return (
    <div className={`mb-6 flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${tones[tone]}`}>
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        {children && <div className="mt-0.5 text-sm text-muted">{children}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** A labelled group of fields inside a form. */
export function FieldGroup({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-4 border-t border-line px-5 py-6 first:border-t-0 md:grid-cols-[190px_1fr]">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </div>
  );
}

export function ProgressBar({ value, max, tone = "bg-progress" }: { value: number; max: number; tone?: string }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-raised" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

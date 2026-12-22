import { fmtDate, fmtMoney } from "@/lib/format";

/** One bar per day. The figures are also given as text for screen readers. */
export function DayBars({ days }: { days: { day: string; minor: number }[] }) {
  const max = Math.max(...days.map((d) => d.minor));
  if (!max) return <p className="text-sm text-muted">No invoices in the last {days.length} days.</p>;
  return (
    <figure>
      <div className="flex h-32 items-end gap-0.5" role="img" aria-label={days.filter((d) => d.minor).map((d) => `${fmtDate(d.day)} ${fmtMoney(d.minor)}`).join(", ")}>
        {days.map((d) => (
          <div key={d.day} className="group relative flex h-full flex-1 items-end" title={`${fmtDate(d.day)}: ${fmtMoney(d.minor)}`}>
            <div className="w-full rounded-t-sm bg-progress group-hover:opacity-75" style={{ height: d.minor ? `${Math.max(2, (d.minor / max) * 100)}%` : "1px" }} />
          </div>
        ))}
      </div>
      <figcaption className="num mt-2 flex justify-between text-xs text-muted"><span>{fmtDate(days[0].day)}</span><span>Highest day {fmtMoney(max)}</span><span>{fmtDate(days.at(-1)!.day)}</span></figcaption>
    </figure>
  );
}

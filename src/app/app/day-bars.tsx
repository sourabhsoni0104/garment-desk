import { fmtDate, fmtMoney } from "@/lib/format";

/** A clean number at or above the highest bar, for the top gridline. */
function ceiling(max: number) {
  const step = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((m) => m * step).find((v) => v >= max)!;
}
const short = (minor: number) => {
  const r = minor / 100;
  const f = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 1 });
  return r >= 1e7 ? `₹${f(r / 1e7)} crore` : r >= 1e5 ? `₹${f(r / 1e5)} lakh` : `₹${f(r)}`;
};

/** One bar per day. Point at a day for its figure; all figures are also given as text for screen readers. */
export function DayBars({ days }: { days: { day: string; minor: number }[] }) {
  const max = Math.max(...days.map((d) => d.minor));
  if (!max) {
    return (
      <div className="grid h-44 place-items-center rounded-xl bg-raised/60 text-center text-sm text-muted">
        <p>No invoices in the last {days.length} days.</p>
      </div>
    );
  }
  const top = ceiling(max);
  return (
    <figure>
      <div className="relative h-44 pt-5">
        <div className="pointer-events-none absolute inset-x-0 bottom-0 top-5" aria-hidden="true">
          {[top, top / 2].map((v, i) => (
            <div key={v} className="absolute inset-x-0 border-t border-line" style={{ top: `${i * 50}%` }}>
              <span className="num absolute -top-[18px] left-0 text-xs text-muted">{short(v)}</span>
            </div>
          ))}
        </div>
        <div className="relative flex h-full items-end gap-[2px] border-b border-line" role="img" aria-label={days.filter((d) => d.minor).map((d) => `${fmtDate(d.day)} ${fmtMoney(d.minor)}`).join(", ")}>
          {days.map((d, i) => (
            <div key={d.day} className="group relative flex h-full flex-1 items-end justify-center">
              {d.minor > 0 && <div className="w-full max-w-6 rounded-t-[4px] bg-progress transition-opacity group-hover:opacity-75" style={{ height: `${Math.max(1.5, (d.minor / top) * 100)}%` }} />}
              <span className={`num pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs text-page group-hover:block ${i < days.length / 2 ? "left-0" : "right-0"}`}>
                <b className="font-semibold">{fmtMoney(d.minor)}</b> on {fmtDate(d.day)}
              </span>
            </div>
          ))}
        </div>
      </div>
      <figcaption className="num mt-2 flex justify-between text-xs text-muted"><span>{fmtDate(days[0].day)}</span><span>{fmtDate(days.at(-1)!.day)}</span></figcaption>
    </figure>
  );
}

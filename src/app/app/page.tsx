import Link from "next/link";
import { canApprove, requireUser } from "@/lib/auth";
import { hasFeature } from "@/lib/features";
import { indiaDay } from "@/lib/gst";
import { isOverdue, lateOrders, lowStock, netCash, openBills, openInvoices, salesByDay } from "@/lib/insights";
import { AskBox } from "./ask/ask-box";
import { DayBars } from "./day-bars";
import { describeEvent } from "@/components/activity";
import { db } from "@/lib/db";
import { daysUntil, fmtDate, fmtMoney, timeAgo } from "@/lib/format";
import { Figure, ProgressBar, Status } from "@/components/ui";

export const metadata = { title: "Dashboard" };

const describe = describeEvent;

function DaysLeft({ days }: { days: number | null }) {
  if (days == null) return null;
  const urgent = days < 7;
  const text = days < 0 ? `${-days} ${days === -1 ? "day" : "days"} late` : days === 0 ? "Ships today" : `${days} ${days === 1 ? "day" : "days"} left`;
  return <span className={`pill num shrink-0 normal-case ${urgent ? "bg-danger-bg text-danger" : "bg-raised text-muted"}`}>{text}</span>;
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const user = await requireUser();
  const { welcome } = await searchParams;
  const f = user.factoryId;
  const [drafts, draftPOs, active, lots, upcoming, events, buyers, mills] = await Promise.all([
    db.saleOrder.findMany({ where: { factoryId: f, status: "draft" }, orderBy: { createdAt: "desc" }, take: 5 }),
    db.purchaseOrder.count({ where: { factoryId: f, status: "draft" } }),
    db.saleOrder.count({ where: { factoryId: f, status: { in: ["approved", "in_production"] } } }),
    db.lot.findMany({ where: { factoryId: f, stage: { not: "dispatched" } } }),
    db.saleOrder.findMany({
      where: { factoryId: f, status: { in: ["approved", "in_production"] }, shipDate: { not: null } },
      orderBy: { shipDate: "asc" },
      take: 6,
      include: { lots: true },
    }),
    db.event.findMany({ where: { factoryId: f }, orderBy: { createdAt: "desc" }, take: 8 }),
    db.buyer.count({ where: { factoryId: f } }),
    db.mill.count({ where: { factoryId: f } }),
  ]);
  const boss = canApprove(user);
  const money = boss && hasFeature(user.factory, "invoicing");
  const draftOrders = await db.saleOrder.count({ where: { factoryId: f, status: "draft" } });
  const [late, low, due, bills, cash, sales, atGate, present, workers, suggestions] = await Promise.all([
    lateOrders(f), hasFeature(user.factory, "materials") ? lowStock(f) : [], money ? openInvoices(f) : [], money ? openBills(f) : [], money ? netCash(f) : 0, money ? salesByDay(f, 30) : [],
    db.purchaseOrder.count({ where: { factoryId: f, status: { in: ["sent", "part_received"] } } }),
    db.attendance.count({ where: { factoryId: f, day: indiaDay(), status: { in: ["present", "half"] } } }),
    db.worker.count({ where: { factoryId: f, active: true } }),
    db.proposal.count({ where: { factoryId: f, status: "open" } }),
  ]);
  const owed = (r: { balance: number }[]) => r.reduce((a, x) => a + x.balance, 0);
  const wip = lots.reduce((a, l) => a + (l.targetQty - l.packed), 0);
  const target = lots.reduce((a, l) => a + l.targetQty, 0);
  const sum = (k: "cut" | "stitched" | "finished" | "packed") => lots.reduce((a, l) => a + l[k], 0);
  const stages = [
    { label: "Cut", done: sum("cut"), tone: "bg-stage-1", on: "text-on-stage-1" },
    { label: "Stitched", done: sum("stitched"), tone: "bg-stage-2", on: "text-on-stage-2" },
    { label: "Finished", done: sum("finished"), tone: "bg-stage-3", on: "text-on-stage-3" },
    { label: "Packed", done: sum("packed"), tone: "bg-stage-4", on: "text-on-stage-4" },
  ];
  const n = (v: number) => v.toLocaleString("en-IN");
  const watch = [
    { href: "/app/risk", label: "Orders late or at risk", v: late.length, bad: late.length > 0, show: true },
    { href: "/app/stock", label: "Items low in stock", v: low.length, bad: low.length > 0, show: hasFeature(user.factory, "materials") },
    { href: "/app/gate", label: "Deliveries expected", v: atGate, bad: false, show: hasFeature(user.factory, "goodsIn") },
    { href: "/app/workers", label: "Workers here today", v: `${present} of ${workers}`, bad: false, show: hasFeature(user.factory, "people") },
    { href: "/app/agents", label: "Agent suggestions", v: suggestions, bad: false, show: boss && hasFeature(user.factory, "agents") },
  ].filter((r) => r.show);

  return (
    <>
      <section className="denim relative mb-6 overflow-hidden rounded-[20px] p-5 sm:p-8">
        <div className="grid grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1fr)_330px] lg:gap-10">
          <div className="flex min-w-0 flex-col justify-between gap-7">
            <div>
              <h1 className="text-[34px] font-semibold leading-[1.05] sm:text-[44px]">Good day, {user.name.split(" ")[0]}</h1>
              <p className="mt-3 text-[15px] text-muted sm:text-base">
                {draftOrders + draftPOs === 0 ? "Nothing is waiting for approval." : <><Link href={boss ? "/app/approvals" : "/app/orders?status=draft"} className="font-medium text-ink underline decoration-1 underline-offset-4">{draftOrders + draftPOs} {draftOrders + draftPOs === 1 ? "draft" : "drafts"}</Link> waiting for approval: {draftOrders} sale, {draftPOs} mill PO.</>}
              </p>
            </div>
            <AskBox compact />
          </div>
          <ul className="self-end divide-y divide-line text-[15px]">
            {watch.map((r) => (
              <li key={r.href}><Link href={r.href} className="group flex items-baseline justify-between gap-3 py-2.5"><span className="text-muted group-hover:text-ink">{r.label}</span><span className={`num text-xl font-semibold leading-none tracking-tight ${r.bad ? "text-danger" : ""}`}>{r.v}</span></Link></li>
            ))}
          </ul>
        </div>
      </section>

      {(welcome || (buyers === 0 && mills === 0)) && (
        <div className="card mb-6 border-brand/40 bg-brand-mist">
          <p className="font-semibold">Get set up in 3 steps</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            <li><Link className="underline" href="/app/mills">Add your mills</Link> with fabrics and indicative rates, so the right mill is picked for each PO.</li>
            <li><Link className="underline" href="/app/orders/new">Paste a buyer WhatsApp message or upload a PO photo</Link> and review the draft.</li>
            <li><Link className="underline" href="/app/settings">Add floor supervisors</Link> with their WhatsApp numbers so they can post lot updates by chat.</li>
          </ol>
        </div>
      )}

      <section className="panel overflow-hidden">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 p-5 sm:p-6">
          <div>
            <h2 className="text-lg font-semibold">On the floor</h2>
            <Link href="/app/floor" className="text-sm font-medium text-link hover:underline">Open the shop floor</Link>
          </div>
          <dl className="flex gap-7 sm:gap-10">
            {[["Active orders", active], ["Open lots", lots.length], ["Pieces in progress", n(wip)]].map(([k, v]) => (
              <div key={k}><dt className="text-[13px] text-muted">{k}</dt><dd className="num mt-1 text-[22px] font-semibold leading-none tracking-[-0.03em]">{v}</dd></div>
            ))}
          </dl>
        </div>
        {lots.length === 0 ? (
          <p className="border-t border-line p-5 text-sm text-muted sm:px-6">No open lots. Start a lot from an approved order to track cutting, stitching, finishing and packing.</p>
        ) : (
          // Each stage is a vat: the dye rises as its pieces are done, and the indigo deepens from stage to stage.
          <div className="grid grid-cols-2 gap-[2px] bg-surface lg:grid-cols-4">
            {stages.map((s) => {
              const pct = target ? Math.min(100, Math.round((s.done / target) * 100)) : 0;
              const inside = pct >= 45; // room for the figures within the dye
              return (
                <div key={s.label}>
                  <p className="border-t border-line px-4 py-2.5 text-sm font-medium sm:px-6">{s.label}</p>
                  <div className="relative h-32 overflow-hidden bg-raised sm:h-40" role="progressbar" aria-label={s.label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                    <div className={`absolute inset-x-0 bottom-0 ${s.tone}`} style={{ height: `${pct}%` }} />
                    <div className={`absolute inset-x-0 px-4 pb-3 sm:px-6 sm:pb-4 ${inside ? s.on : "text-ink"}`} style={{ bottom: inside ? 0 : `${pct}%` }}>
                      <p className="num text-[30px] font-semibold leading-none tracking-[-0.035em] sm:text-[36px]">{n(s.done)}</p>
                      <p className="num mt-1.5 text-[13px]">{pct}% of {n(target)}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {money && (
        <section className="panel mt-6 grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)]">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-5 p-5 sm:p-6 lg:grid-cols-1 lg:border-r lg:border-line">
            {([
              ["Customers owe you", fmtMoney(owed(due)), `${due.filter((i) => isOverdue(i.dueDate)).length} overdue`],
              ["You owe suppliers", fmtMoney(owed(bills)), `${bills.length} ${bills.length === 1 ? "bill" : "bills"}`],
              ["Net cash recorded here", fmtMoney(cash), null],
            ] as const).map(([k, v, hint], i) => (
              <div key={k} className={i === 0 ? "max-lg:col-span-2" : ""}>
                <dt className="text-[13px] font-medium text-muted">{k}</dt>
                <dd className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5"><span className={`num font-semibold leading-none tracking-[-0.035em] ${i === 0 ? "text-[34px]" : "text-[22px]"}`}><Figure value={v} /></span>{hint && <span className="text-[13px] text-muted">{hint}</span>}</dd>
              </div>
            ))}
          </dl>
          <div className="min-w-0 p-5 max-lg:border-t max-lg:border-line sm:p-6">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[15px] font-semibold">Sales by day, before GST</h2>
              <p className="text-[13px] text-muted">Today <span className="num font-medium text-ink">{fmtMoney(sales.at(-1)?.minor ?? 0)}</span></p>
            </div>
            <DayBars days={sales} />
          </div>
        </section>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="panel">
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
            <h2 className="text-[15px] font-semibold">Waiting for your approval</h2>
            <Link href={boss ? "/app/approvals" : "/app/orders?status=draft"} className="text-sm font-medium text-link hover:underline">All approvals</Link>
          </div>
          {drafts.length === 0 ? (
            <p className="p-5 text-sm text-muted">Nothing waiting. New WhatsApp orders will appear here as drafts.</p>
          ) : (
            <ul className="p-2">
              {drafts.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-3 rounded-xl p-3 hover:bg-raised">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      <span className="num font-medium">{o.number}</span>
                      <span className="truncate">{o.styleName}</span>
                      <Status value="draft" />
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted">
                      {o.buyerName ?? "Unknown buyer"} · <span className="num">{n(o.quantity)}</span> pcs · via {o.source === "whatsapp" ? "WhatsApp" : o.source}
                    </p>
                  </div>
                  <Link href={`/app/orders/${o.id}`} className="btn-sm shrink-0" aria-label={`Review ${o.number}`}>Review</Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <div className="border-b border-line px-5 py-3.5">
            <h2 className="text-[15px] font-semibold">Next shipments</h2>
          </div>
          {upcoming.length === 0 ? (
            <p className="p-5 text-sm text-muted">No approved orders with ship dates yet.</p>
          ) : (
            <ul className="p-2">
              {upcoming.map((o) => {
                const packed = o.lots.reduce((a, l) => a + l.packed, 0);
                return (
                  <li key={o.id}>
                    <Link href={`/app/orders/${o.id}`} className="block rounded-xl p-3 hover:bg-raised">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <p className="flex min-w-0 items-center gap-2 text-sm">
                          <span className="num font-medium">{o.number}</span>
                          <span className="truncate">{o.styleName}</span>
                        </p>
                        <DaysLeft days={daysUntil(o.shipDate)} />
                      </div>
                      <div className="flex items-center gap-3">
                        <ProgressBar value={packed} max={o.quantity} />
                        <span className="num w-28 shrink-0 text-right text-xs text-muted">{n(packed)} / {n(o.quantity)}</span>
                      </div>
                      <p className="mt-1 text-xs text-muted">Ships <span className="num">{fmtDate(o.shipDate)}</span></p>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="panel mt-6">
        <div className="border-b border-line px-5 py-3.5">
          <h2 className="text-[15px] font-semibold">Activity</h2>
        </div>
        {events.length === 0 ? (
          <p className="p-5 text-sm text-muted">No activity yet.</p>
        ) : (
          <ul className="p-2">
            {events.map((e) => {
              const a = describe(e.action);
              const Icon = a.icon;
              return (
                <li key={e.id} className="flex items-start justify-between gap-4 p-3 text-sm">
                  <div className="flex min-w-0 gap-3">
                    <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full ${a.tone}`} aria-hidden="true">
                      <Icon className="h-3.5 w-3.5" strokeWidth={2} />
                    </span>
                    <p className="min-w-0">
                      <span className="font-medium">{e.actor ?? "System"}</span> <span className="text-muted">{a.text}</span> {e.detail}
                    </p>
                  </div>
                  <span className="num shrink-0 text-xs text-muted">{timeAgo(e.createdAt)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

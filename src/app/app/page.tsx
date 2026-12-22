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
import { PageHeader, ProgressBar, Stat, StatBar, Status } from "@/components/ui";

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
    { label: "Cut", done: sum("cut"), tone: "bg-rust" },
    { label: "Stitched", done: sum("stitched"), tone: "bg-info" },
    { label: "Finished", done: sum("finished"), tone: "bg-plum" },
    { label: "Packed", done: sum("packed"), tone: "bg-ok" },
  ];
  const n = (v: number) => v.toLocaleString("en-IN");

  return (
    <>
      <PageHeader title={`Good day, ${user.name.split(" ")[0]}`} subtitle="Everything waiting on you, in one place." />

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

      <StatBar>
        <Stat label="Drafts awaiting approval" value={draftOrders + draftPOs} hint={`${draftOrders} sale · ${draftPOs} mill PO`} />
        <Stat label="Active orders" value={active} />
        <Stat label="Open lots" value={lots.length} />
        <Stat label="Pieces in progress" value={n(wip)} />
      </StatBar>

      {money && (
        <div className="mt-4">
          <StatBar>
            <Stat label="Customers owe you" value={fmtMoney(owed(due))} hint={`${due.filter((i) => isOverdue(i.dueDate)).length} overdue`} />
            <Stat label="You owe suppliers" value={fmtMoney(owed(bills))} hint={`${bills.length} ${bills.length === 1 ? "bill" : "bills"}`} />
            <Stat label="Net cash recorded here" value={fmtMoney(cash)} />
            <Stat label="Sales today, before GST" value={fmtMoney(sales.at(-1)?.minor ?? 0)} />
          </StatBar>
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <AskBox compact />
        <ul className="panel h-fit divide-y divide-line text-sm">
          {[
            { href: "/app/risk", label: "Orders late or at risk", v: late.length, bad: late.length > 0, show: true },
            { href: "/app/stock", label: "Items low in stock", v: low.length, bad: low.length > 0, show: hasFeature(user.factory, "materials") },
            { href: "/app/gate", label: "Deliveries expected", v: atGate, bad: false, show: hasFeature(user.factory, "goodsIn") },
            { href: "/app/workers", label: "Workers here today", v: `${present} of ${workers}`, bad: false, show: hasFeature(user.factory, "people") },
            { href: "/app/agents", label: "Agent suggestions", v: suggestions, bad: false, show: boss && hasFeature(user.factory, "agents") },
          ].filter((r) => r.show).map((r) => (
            <li key={r.href}><Link href={r.href} className="flex justify-between gap-3 px-5 py-2.5 hover:bg-raised"><span>{r.label}</span><span className={`num font-medium ${r.bad ? "text-danger" : ""}`}>{r.v}</span></Link></li>
          ))}
        </ul>
      </div>
      {money && sales.some((d) => d.minor) && <section className="card mt-6"><h2 className="mb-4 text-base font-semibold">Sales by day, before GST</h2><DayBars days={sales} /></section>}

      <section className="card mt-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Production progress</h2>
          <Link href="/app/floor" className="text-sm font-medium text-link hover:underline">View shop floor</Link>
        </div>
        {lots.length === 0 ? (
          <p className="text-sm text-muted">No open lots. Start a lot from an approved order to track cutting, stitching, finishing and packing.</p>
        ) : (
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
            {stages.map((s) => (
              <div key={s.label}>
                <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs text-muted">
                  <span>{s.label}</span>
                  <span><span className="num font-medium text-ink">{n(s.done)}</span> of <span className="num">{n(target)}</span></span>
                </div>
                <ProgressBar value={s.done} max={target} tone={s.tone} />
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="panel">
          <div className="flex items-center justify-between gap-3 border-b border-line p-5">
            <h2 className="text-base font-semibold">Waiting for your approval</h2>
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
          <div className="border-b border-line p-5">
            <h2 className="text-base font-semibold">Next shipments</h2>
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
        <div className="border-b border-line p-5">
          <h2 className="text-base font-semibold">Activity</h2>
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

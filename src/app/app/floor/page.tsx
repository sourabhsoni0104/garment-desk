import Link from "next/link";
import { canApprove, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, timeAgo } from "@/lib/format";
import { DaysLeft, Empty, PageHeader, Stat, StatBar } from "@/components/ui";
import { Submit } from "@/components/submit";
import { dispatchLot, recordProduction } from "../actions";

export const metadata = { title: "Shop floor" };

const COLUMNS = [
  { key: "cutting", title: "Cutting", dot: "bg-stage-1" },
  { key: "stitching", title: "Stitching", dot: "bg-stage-2" },
  { key: "finishing", title: "Finishing", dot: "bg-stage-3" },
  { key: "packing", title: "Packing", dot: "bg-stage-4" },
  { key: "packed", title: "Ready to dispatch", dot: "bg-ok" },
] as const;

/** One stage of a lot: label, a bar against the lot's target, and the count. */
function StageRow({ label, done, target, tone }: { label: string; done: number; target: number; tone: string }) {
  const pct = target ? Math.min(100, Math.round((done / target) * 100)) : 0;
  return (
    <div className="flex items-center gap-2 text-xs">
      <dt className="w-14 shrink-0 text-muted">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-center gap-2">
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised" aria-hidden="true">
          <span className={`block h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
        </span>
        <span className="num w-10 shrink-0 text-right font-medium">{done.toLocaleString("en-IN")}</span>
      </dd>
    </div>
  );
}

export default async function Floor() {
  const user = await requireUser();
  const lots = await db.lot.findMany({
    where: { factoryId: user.factoryId, stage: { not: "dispatched" } },
    include: { saleOrder: { select: { id: true, number: true, styleName: true, shipDate: true } }, logs: { orderBy: { createdAt: "desc" }, take: 1 } },
    orderBy: { createdAt: "asc" },
  });
  const approver = canApprove(user);
  const n = (v: number) => v.toLocaleString("en-IN");
  const target = lots.reduce((a, l) => a + l.targetQty, 0);
  const packed = lots.reduce((a, l) => a + l.packed, 0);
  const ready = lots.filter((l) => l.stage === "packed").length;

  return (
    <>
      <PageHeader title="Shop floor" subtitle="Add counts as work finishes. Supervisors can also send them on WhatsApp, like “LOT-101 stitching 120”." />
      {lots.length === 0 ? (
        <Empty title="No open lots" body="Approve a sale order, then start a lot from the order page." href="/app/orders?status=approved" cta="See approved orders" />
      ) : (
        <>
          <StatBar>
            <Stat label="Open lots" value={lots.length} />
            <Stat label="Pieces to make" value={n(target)} />
            <Stat label="Packed so far" value={n(packed)} hint={target ? `${Math.round((packed / target) * 100)}%` : undefined} />
            <Stat label="Ready to dispatch" value={ready} hint={ready === 1 ? "lot" : "lots"} />
          </StatBar>

          <div className="mt-6 grid gap-3 lg:grid-cols-[repeat(5,minmax(194px,1fr))] lg:overflow-x-auto lg:pb-2">
            {COLUMNS.map((col) => {
              const inCol = lots.filter((l) => l.stage === col.key);
              return (
                <section key={col.key} className={`min-w-0 rounded-2xl bg-raised/80 p-2 ${inCol.length === 0 ? "max-lg:py-2" : ""}`}>
                  <h2 className="flex items-center justify-between gap-2 px-2 py-1.5 text-sm font-semibold">
                    <span className="flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-full ${col.dot}`} aria-hidden="true" />
                      {col.title}
                    </span>
                    <span className="num text-xs font-medium text-muted">{inCol.length}</span>
                  </h2>
                  {inCol.length === 0 ? (
                    <p className="hidden px-1.5 pb-2 pt-1 text-xs text-muted lg:block">Nothing here.</p>
                  ) : (
                    <div className="mt-2 space-y-2.5">
                      {inCol.map((l) => (
                        <article key={l.id} className="panel !rounded-xl p-3.5">
                          <p className="flex items-center justify-between gap-2"><Link href={`/app/lots/${l.id}`} className="num text-sm font-semibold hover:underline">{l.number}</Link>{l.onHold && <span className="pill normal-case bg-danger-bg text-danger">On hold</span>}</p>
                          <Link href={`/app/orders/${l.saleOrder.id}`} className="mt-0.5 block truncate text-sm hover:underline">
                            {l.saleOrder.styleName}
                          </Link>
                          <p className="text-xs text-muted"><span className="num">{l.saleOrder.number}</span> · ships <span className="num">{fmtDate(l.saleOrder.shipDate)}</span></p>
                          <div className="mt-1.5"><DaysLeft date={l.saleOrder.shipDate} /></div>

                          <dl className="mt-3 space-y-1.5">
                            <StageRow label="Cut" done={l.cut} target={l.targetQty} tone="bg-stage-1" />
                            <StageRow label="Stitched" done={l.stitched} target={l.targetQty} tone="bg-stage-2" />
                            <StageRow label="Finished" done={l.finished} target={l.targetQty} tone="bg-stage-3" />
                            <StageRow label="Packed" done={l.packed} target={l.targetQty} tone="bg-stage-4" />
                          </dl>
                          <p className="mt-2 text-[11px] text-muted">
                            Target <span className="num">{n(l.targetQty)}</span>
                            {l.logs[0] ? ` · updated ${timeAgo(l.logs[0].createdAt)} by ${l.logs[0].byName ?? "someone"}` : " · no counts yet"}
                          </p>

                          {col.key === "packed" ? (
                            approver && !l.onHold && (
                              <form action={dispatchLot.bind(null, l.id)} className="mt-3">
                                <Submit className="btn w-full" pending="Saving…">Mark dispatched</Submit>
                              </form>
                            )
                          ) : (
                            <form action={recordProduction.bind(null, l.id)} className="mt-3 space-y-2 border-t border-line pt-3">
                              <div>
                                <label className="sr-only" htmlFor={`stage-${l.id}`}>Stage</label>
                                <select id={`stage-${l.id}`} name="stage" defaultValue={col.key} className="input min-h-10">
                                  <option value="cutting">Pieces cut</option>
                                  <option value="stitching">Pieces stitched</option>
                                  <option value="finishing">Pieces finished</option>
                                  <option value="packing">Pieces packed</option>
                                </select>
                              </div>
                              <div className="flex gap-2">
                                <div className="min-w-0 flex-1">
                                  <label className="sr-only" htmlFor={`qty-${l.id}`}>How many</label>
                                  <input id={`qty-${l.id}`} name="qty" type="number" inputMode="numeric" min={1} placeholder="Qty" className="input num min-h-10" required />
                                </div>
                                <Submit className="btn-ghost shrink-0" pending="…">Add</Submit>
                              </div>
                            </form>
                          )}
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

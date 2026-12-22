import Link from "next/link";
import { canApprove } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { indiaDay } from "@/lib/gst";
import { openModule } from "@/lib/gate";
import { addDays, isWorkday, workdays } from "@/lib/planning";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, Pill, qty, Table, words } from "@/components/fields";
import { PageHeader, Panel, ProgressBar } from "@/components/ui";
import { addDowntime, planProduction, saveCentre } from "../factory-actions";
import { STAGE_OPTIONS } from "../stock/options";

export const metadata = { title: "Planning board" };
const TONE: Record<string, string> = { cutting: "bg-stage-1 text-on-stage-1", stitching: "bg-stage-2 text-on-stage-2", finishing: "bg-stage-3 text-on-stage-3", packing: "bg-stage-4 text-on-stage-4" };

export default async function Planning() {
  const user = await openModule("planning");
  const f = user.factoryId;
  const now = indiaDay();
  const [centres, cards, down] = await Promise.all([
    db.workCenter.findMany({ where: { factoryId: f }, orderBy: [{ stage: "asc" }, { name: "asc" }] }),
    db.jobCard.findMany({ where: { factoryId: f }, include: { lot: { include: { saleOrder: true } }, workCenter: true }, orderBy: [{ startDay: "asc" }, { number: "asc" }] }),
    db.downtime.findMany({ where: { factoryId: f, day: { gte: addDays(now, -30) } }, include: { workCenter: true }, orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const open = cards.filter((c) => c.done < c.qty);
  const days = Array.from({ length: 21 }, (_, i) => addDays(now, i)).filter(isWorkday).slice(0, 14);
  const approver = canApprove(user);
  const load = (id: string, d: string) => open.filter((c) => c.workCenterId === id && c.startDay <= d && c.endDay >= d);
  // An order whose last operation ends after its ship date cannot make it as things stand.
  const finish = new Map<string, { end: string; card: (typeof open)[number] }>();
  for (const c of open) if (c.endDay > (finish.get(c.lot.saleOrderId)?.end ?? "")) finish.set(c.lot.saleOrderId, { end: c.endDay, card: c });
  const late = [...finish.values()].filter(({ end, card }) => card.lot.saleOrder.shipDate && end > card.lot.saleOrder.shipDate.toISOString().slice(0, 10));

  return (
    <>
      <PageHeader title="Planning board" subtitle="Lots are spread over your work centres by capacity, earliest ship date first. A stage is split across several centres when that finishes it sooner.">
        {approver && <ActionForm action={planProduction} submit="Plan production" pending="Planning…" className="" />}
      </PageHeader>
      {late.length > 0 && (
        <div className="mb-6 rounded-2xl border border-danger/40 bg-danger-bg p-4 text-sm">
          <p className="font-semibold">On this plan, {late.length} order{late.length === 1 ? " finishes" : "s finish"} after the ship date</p>
          <ul className="mt-1">{late.map(({ end, card }) => <li key={card.id}><Link className="num underline" href={`/app/orders/${card.lot.saleOrderId}`}>{card.lot.saleOrder.number}</Link>: ready {fmtDate(end)}, due {fmtDate(card.lot.saleOrder.shipDate)}</li>)}</ul>
        </div>
      )}
      <Panel title="Next 14 working days">
        {centres.length === 0 ? <p className="p-5 text-sm text-muted">Add your cutting tables, sewing lines, finishing and packing benches below, then plan.</p> : (
          <div className="overflow-x-auto p-3">
            <table className="w-full min-w-[900px] table-fixed border-separate border-spacing-1 text-[13px]">
              <thead><tr><th scope="col" className="w-36 text-left font-medium text-muted">Work centre</th>{days.map((d) => <th scope="col" key={d} className={`num font-medium ${d === now ? "text-link" : "text-muted"}`}>{fmtDate(d).replace(/ \d{4}$/, "")}</th>)}</tr></thead>
              <tbody>
                {centres.map((c) => (
                  <tr key={c.id}>
                    <th scope="row" className="text-left align-top font-medium">{c.name}<span className="block font-normal text-muted">{qty(c.capacityPerDay)} a day</span></th>
                    {days.map((d) => {
                      const on = load(c.id, d);
                      return <td key={d} className="h-12 rounded-[9px] bg-raised/70 p-0.5 align-top">{on.map((j) => <Link key={j.id} href={`/app/lots/${j.lotId}`} title={`${j.number}: ${j.lot.number}, ${j.qty} pcs`} className={`num mb-0.5 block truncate rounded-[7px] px-1 py-1.5 text-center font-medium hover:opacity-85 ${TONE[j.stage]}`}>{j.lot.number.replace("LOT-", "L")}</Link>)}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Panel title="Job cards">
            <Table head={["Card", "Lot", "Stage", "Where", "Dates", "Done"]} empty="No open job cards. Start a lot, then plan production." rows={open.map((c) => [<span key="n" className="num font-medium">{c.number}</span>, <Link key="l" href={`/app/lots/${c.lotId}`} className="hover:underline"><span className="num">{c.lot.number}</span> {c.lot.saleOrder.styleName}</Link>, words(c.stage), c.workCenter.name, <span key="d" className={c.endDay < now ? "text-danger" : ""}>{fmtDate(c.startDay)} to {fmtDate(c.endDay)}</span>, <div key="p" className="w-28"><ProgressBar value={c.done} max={c.qty} /><span className="num text-xs text-muted">{qty(c.done)} / {qty(c.qty)}</span></div>])} />
          </Panel>
          <Panel title="Load on each work centre">
            <Table head={["Work centre", "Stage", "Plant", "Pieces waiting", "Days of work", "Use, next 14 days"]} right={[3, 4, 5]} empty="No work centres yet." rows={centres.map((c) => {
              const mine = open.filter((j) => j.workCenterId === c.id);
              const pcs = mine.reduce((a, j) => a + j.qty - j.done, 0);
              const busy = new Set(mine.flatMap((j) => workdays(j.startDay < now ? now : j.startDay, j.endDay))).size;
              const pct = Math.min(100, Math.round((Math.min(busy, days.length) / days.length) * 100));
              return [c.name, words(c.stage), c.plant, qty(pcs), (pcs / c.capacityPerDay).toFixed(1), <Pill key="u" tone={pct >= 95 ? "danger" : pct >= 60 ? "ok" : "plain"}>{pct}%</Pill>];
            })} />
          </Panel>
          <Panel title="Stoppages, last 30 days"><Table head={["Day", "Where", "Reason", "Minutes"]} right={[3]} empty="No stoppages recorded." rows={down.map((d) => [fmtDate(d.day), d.workCenter.name, d.reason, qty(d.minutes)])} /></Panel>
        </div>
        <div className="space-y-6">
          {approver && (
            <Panel title="Add or change a work centre">
              <ActionForm action={saveCentre} submit="Save">
                <Field label="Name" name="name" placeholder="Line 1" required hint="Same name changes the existing one" wide />
                <Pick label="Stage" name="stage" options={STAGE_OPTIONS} defaultValue="stitching" />
                <Field label="Pieces per day" name="capacityPerDay" type="number" required />
                <Field label="Plant" name="plant" wide />
              </ActionForm>
            </Panel>
          )}
          {centres.length > 0 && (
            <Panel title="Record a stoppage">
              <ActionForm action={addDowntime} submit="Record">
                <Pick label="Where" name="workCenterId" options={centres.map((c) => ({ value: c.id, label: c.name }))} wide />
                <Pick label="Reason" name="reason" options={["Machine breakdown", "No material", "No power", "No operator", "Style change", "Quality problem", "Other"].map((v) => ({ value: v, label: v }))} />
                <Field label="Minutes" name="minutes" type="number" required />
              </ActionForm>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

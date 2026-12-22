import Link from "next/link";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { indiaDay } from "@/lib/gst";
import { openModule } from "@/lib/gate";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, Pill, Table, words } from "@/components/fields";
import { PageHeader, Panel } from "@/components/ui";
import { saveSample, toggleMilestone } from "../factory-actions";

export const metadata = { title: "Order calendar" };
const KINDS = ["proto", "fit", "size_set", "pre_production", "shipment"].map((value) => ({ value, label: words(value) }));
const STATES = [["making", "Being made"], ["sent", "Sent to buyer"], ["changes", "Changes asked for"], ["approved", "Approved"]].map(([value, label]) => ({ value, label }));

export default async function Calendar() {
  const user = await openModule("merchandising");
  const f = user.factoryId;
  const [orders, samples] = await Promise.all([
    db.saleOrder.findMany({ where: { factoryId: f, status: { in: ["draft", "approved", "in_production"] } }, include: { milestones: { orderBy: { dueAt: "asc" } } }, orderBy: { shipDate: "asc" } }),
    db.sample.findMany({ where: { factoryId: f }, include: { saleOrder: true }, orderBy: { createdAt: "desc" }, take: 60 }),
  ]);
  const now = indiaDay();
  const planned = orders.filter((o) => o.milestones.length);
  return (
    <>
      <PageHeader title="Order calendar" subtitle="Each approved order gets its steps counted back from the ship date. Tick them off as they happen; late ones turn red." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          {planned.length === 0 && <Panel title="No calendars yet"><p className="p-5 text-sm text-muted">Approve an order that has a ship date.</p></Panel>}
          {planned.map((o) => {
            const late = o.milestones.filter((m) => !m.doneAt && m.dueAt.toISOString().slice(0, 10) < now).length;
            return (
              <Panel key={o.id} title={`${o.number} ${o.styleName}`} action={<span className="flex items-center gap-2 text-xs text-muted">{late > 0 && <Pill tone="danger">{late} late</Pill>}<Link href={`/app/orders/${o.id}`} className="hover:underline">Ships {fmtDate(o.shipDate)}</Link></span>}>
                <ol className="grid gap-x-6 p-3 sm:grid-cols-2">
                  {o.milestones.map((m) => {
                    const overdue = !m.doneAt && m.dueAt.toISOString().slice(0, 10) < now;
                    return <li key={m.id} className="flex items-center justify-between gap-3 px-2 py-1.5 text-sm"><span className={m.doneAt ? "text-muted line-through" : overdue ? "text-danger" : ""}>{m.name}<span className="num block text-xs">{fmtDate(m.dueAt)}</span></span><form action={async () => { "use server"; await toggleMilestone(m.id); }}><button className="btn-sm" aria-label={`${m.doneAt ? "Undo" : "Done"}: ${m.name}`}>{m.doneAt ? "Undo" : "Done"}</button></form></li>;
                  })}
                </ol>
              </Panel>
            );
          })}
        </div>
        <div className="space-y-6">
          <Panel title="Add a sample">
            {orders.length === 0 ? <p className="p-5 text-sm text-muted">No open orders.</p> : (
              <ActionForm action={saveSample} submit="Add sample">
                <Pick label="Order" name="saleOrderId" options={orders.map((o) => ({ value: o.id, label: `${o.number} ${o.styleName}` }))} wide />
                <Pick label="Sample" name="kind" options={KINDS} />
                <Field label="Due" name="dueAt" type="date" />
              </ActionForm>
            )}
          </Panel>
          <Panel title="Samples">
            {samples.length === 0 ? <p className="p-5 text-sm text-muted">No samples yet.</p> : (
              <ul className="divide-y divide-line">
                {samples.map((s) => (
                  <li key={s.id}>
                    <p className="px-5 pt-4 text-sm font-medium">{words(s.kind)}, {s.saleOrder?.number}<span className="font-normal text-muted"> revision {s.revision}{s.dueAt ? `, due ${fmtDate(s.dueAt)}` : ""}</span></p>
                    <ActionForm action={saveSample} submit="Save" keep buttonClass="btn-sm">
                      <input type="hidden" name="id" value={s.id} />
                      <Pick label="Status" name="status" options={STATES} defaultValue={s.status} />
                      <Field label="Buyer comments" name="comments" defaultValue={s.comments ?? ""} />
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Steps due this week"><Table head={["Order", "Step", "Due"]} empty="Nothing due." rows={planned.flatMap((o) => o.milestones.filter((m) => !m.doneAt && m.dueAt.getTime() < Date.now() + 7 * 86_400_000).map((m) => [<span key="n" className="num">{o.number}</span>, m.name, fmtDate(m.dueAt)]))} /></Panel>
        </div>
      </div>
    </>
  );
}

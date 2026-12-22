import Link from "next/link";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { indiaDay } from "@/lib/gst";
import { openModule } from "@/lib/gate";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, Pill, qty, Table } from "@/components/fields";
import { PageHeader, Panel } from "@/components/ui";
import { receiveJobWork, sendJobWork } from "../factory-actions";

export const metadata = { title: "Job work" };

export default async function JobWork() {
  const user = await openModule("jobwork");
  const f = user.factoryId;
  const [rows, lots] = await Promise.all([
    db.jobWork.findMany({ where: { factoryId: f }, include: { lot: true }, orderBy: [{ closedAt: { sort: "asc", nulls: "first" } }, { sentAt: "desc" }], take: 100 }),
    db.lot.findMany({ where: { factoryId: f, stage: { not: "dispatched" } }, include: { saleOrder: { select: { styleName: true } } } }),
  ]);
  const yearAgo = new Date(Date.now() - 365 * 86_400_000);
  return (
    <>
      <PageHeader title="Job work" subtitle="Pieces sent out for embroidery, washing or printing on a returnable challan. GST treats goods not back within a year as a sale."><a className="btn-ghost" href="/api/export/report?name=itc04">ITC-04 list</a></PageHeader>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title="Challans" className="h-fit">
          <Table head={["Challan", "Job worker", "Lot", "Sent", "Back", "Lost", "Due", "Receive"]} right={[3, 4, 5]} empty="Nothing sent out yet." rows={rows.map((j) => [
            <Link key="n" href={`/app/jobwork/${j.id}`} className="num font-medium hover:underline">{j.number}</Link>,
            <span key="v">{j.vendor}<span className="block text-xs text-muted">{j.process}</span></span>, j.lot?.number, qty(j.qtySent), qty(j.qtyBack), qty(j.qtyLoss),
            j.closedAt ? <Pill key="c" tone="ok">Closed</Pill> : <span key="d" className={j.sentAt < yearAgo || (j.dueAt && j.dueAt.toISOString().slice(0, 10) < indiaDay()) ? "text-danger" : ""}>{j.sentAt < yearAgo ? "Over a year out" : fmtDate(j.dueAt)}</span>,
            j.closedAt ? "" : <ActionForm key="r" action={receiveJobWork.bind(null, j.id)} submit="Save" className="flex items-end gap-1.5" buttonClass="btn-sm"><input name="back" type="number" min={0} className="input num w-20" placeholder="Back" aria-label={`Pieces back on ${j.number}`} /><input name="loss" type="number" min={0} className="input num w-20" placeholder="Lost" aria-label={`Pieces lost on ${j.number}`} /></ActionForm>,
          ])} />
        </Panel>
        <Panel title="Send out" className="h-fit">
          <ActionForm action={sendJobWork} submit="Create challan">
            <Field label="Job worker" name="vendor" required wide />
            <Field label="Their GSTIN" name="vendorGstin" maxLength={15} />
            <Field label="Process" name="process" list="processes" required />
            <datalist id="processes">{["Embroidery", "Washing", "Printing", "Dyeing", "Stitching"].map((p) => <option key={p} value={p} />)}</datalist>
            <Pick label="Lot" name="lotId" empty="None" options={lots.map((l) => ({ value: l.id, label: `${l.number} ${l.saleOrder.styleName}` }))} wide />
            <Field label="Goods" name="description" placeholder="Cut shirt fronts" />
            <Field label="HSN" name="hsn" maxLength={8} />
            <Field label="Pieces" name="qtySent" type="number" required />
            <Field label="Value of goods, ₹" name="value" type="number" />
            <Field label="Rate per piece, ₹" name="rate" type="number" />
            <Field label="Back by" name="dueAt" type="date" />
          </ActionForm>
        </Panel>
      </div>
    </>
  );
}

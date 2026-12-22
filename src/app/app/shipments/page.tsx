import Link from "next/link";
import { canApprove, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, Pill, qty, Table } from "@/components/fields";
import { PageHeader, Panel } from "@/components/ui";
import { dispatchWithTransport, markDelivered } from "../factory-actions";

export const metadata = { title: "Dispatch" };

export default async function Shipments() {
  const user = await requireUser();
  const f = user.factoryId;
  const [ready, rows] = await Promise.all([
    db.lot.findMany({ where: { factoryId: f, stage: "packed" }, include: { saleOrder: true } }),
    db.shipment.findMany({ where: { factoryId: f }, include: { saleOrder: true }, orderBy: { shippedAt: "desc" }, take: 80 }),
  ]);
  const free = ready.filter((l) => !l.onHold);
  return (
    <>
      <PageHeader title="Dispatch" subtitle="Send packed lots out with their transport details, then mark them delivered." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title="Shipments" className="h-fit">
          <Table head={["Shipment", "Order", "Pieces", "Cartons", "Transport", "Sent", ""]} right={[2, 3]} empty="Nothing dispatched yet." rows={rows.map((s) => [<Link key="n" href={`/app/shipments/${s.id}`} className="num font-medium hover:underline">{s.number}</Link>, <Link key="o" href={`/app/orders/${s.saleOrderId}`} className="hover:underline"><span className="num">{s.saleOrder.number}</span> {s.saleOrder.buyerName}</Link>, qty(s.qty), s.cartons, [s.carrier, s.vehicle, s.lrNumber && `LR ${s.lrNumber}`].filter(Boolean).join(", "), fmtDate(s.shippedAt), s.status === "delivered" ? <Pill key="d" tone="ok">Delivered</Pill> : <ActionForm key="d" action={markDelivered.bind(null, s.id)} submit="Delivered" className="" buttonClass="btn-sm" />])} />
        </Panel>
        {canApprove(user) && (
          <Panel title="Dispatch a lot" className="h-fit">
            {ready.length > free.length && <p className="px-5 pt-4 text-sm text-danger">{ready.length - free.length} packed lot{ready.length - free.length === 1 ? " is" : "s are"} on hold for quality.</p>}
            {free.length === 0 ? <p className="p-5 text-sm text-muted">No lot is fully packed and cleared.</p> : (
              <ActionForm action={dispatchWithTransport} submit="Dispatch" pending="Saving…">
                <Pick label="Lot" name="lotId" options={free.map((l) => ({ value: l.id, label: `${l.number} ${l.saleOrder.styleName}, ${l.targetQty} pcs` }))} wide />
                <Field label="Cartons" name="cartons" type="number" defaultValue={1} />
                <Field label="Transporter" name="carrier" />
                <Field label="Vehicle" name="vehicle" />
                <Field label="LR number" name="lrNumber" />
              </ActionForm>
            )}
          </Panel>
        )}
      </div>
    </>
  );
}

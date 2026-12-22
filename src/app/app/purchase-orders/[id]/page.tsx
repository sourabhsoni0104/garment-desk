import Link from "next/link";
import { notFound } from "next/navigation";
import { canApprove, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, fmtMoney, fromMinor, isoDate } from "@/lib/format";
import { Crumbs, DaysLeft, EngineBadge, FieldGroup, Notice, Status, Steps } from "@/components/ui";
import { hasFeature } from "@/lib/features";
import { Submit } from "@/components/submit";
import { approvePO, deleteDraftPO, sendPO, setPOStatus, updatePO } from "../../actions";

const FLOW = ["draft", "approved", "sent", "received"];

export default async function PODetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const po = await db.purchaseOrder.findFirst({ where: { id, factoryId: user.factoryId }, include: { saleOrder: true, mill: true, item: true, receipts: true } });
  if (!po) notFound();
  const [mills, orders] = await Promise.all([
    db.mill.findMany({ where: { factoryId: user.factoryId }, orderBy: { name: "asc" } }),
    db.saleOrder.findMany({ where: { factoryId: user.factoryId, status: { not: "cancelled" } }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, number: true, styleName: true } }),
  ]);
  const approver = canApprove(user);
  const editable = po.status === "draft" || approver;
  const closed = po.status === "received" || po.status === "cancelled";
  const total = po.rateMinor != null ? Math.round(po.rateMinor * po.quantity) : null;

  return (
    <>
      <Crumbs items={[{ href: "/app/purchase-orders", label: "Mill POs" }, { label: po.number }]} />
      <div className="mb-5">
        <h1 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xl font-semibold leading-tight">
          <span className="num">{po.number}</span>
          <span>{po.fabric}</span>
          <Status value={po.status} />
        </h1>
        <p className="mt-1 text-sm text-muted">
          {po.millName ?? "No mill chosen yet"}
          {po.saleOrder ? <> · for <Link className="hover:underline" href={`/app/orders/${po.saleOrder.id}`}><span className="num">{po.saleOrder.number}</span> {po.saleOrder.styleName}</Link></> : ""}
        </p>
      </div>

      {po.status === "cancelled" ? (
        <Notice tone="danger" title="This PO is cancelled" />
      ) : (
        <Steps steps={["Draft", "Approved", "Sent to mill", "Received"]} current={po.status === "part_received" ? 2 : FLOW.indexOf(po.status)} />
      )}

      {po.status === "draft" && (
        <Notice
          tone="warn"
          title="Waiting for approval"
          actions={
            approver ? (
              <>
                <form action={deleteDraftPO.bind(null, po.id)}><button className="btn-danger">Delete draft</button></form>
                <form action={approvePO.bind(null, po.id)}><Submit pending="Approving…">Approve PO</Submit></form>
              </>
            ) : undefined
          }
        >
          {approver ? "Check the mill, quantity and rate. Approving does not message the mill; sending is a separate step." : "An owner or manager must approve this PO."}
        </Notice>
      )}
      {po.status === "approved" && approver && (
        <Notice title="Approved and ready to send" actions={<form action={sendPO.bind(null, po.id)}><Submit pending="Sending…">Send to mill</Submit></form>}>
          {po.mill?.phone ? `It will go to ${po.millName} on WhatsApp.` : "Add the mill's WhatsApp number on the Mills screen to send it by chat."}
        </Notice>
      )}
      {["sent", "part_received"].includes(po.status) && (
        <Notice
          tone={po.millStatus === "rejected" ? "danger" : po.millStatus ? "ok" : "info"}
          title={po.millStatus === "rejected" ? "The mill says it cannot supply this" : po.millStatus ? `The mill says: ${po.millStatus.replace("_", " ")}` : "The mill has not answered yet"}
          actions={hasFeature(user.factory, "goodsIn") ? <Link className="btn" href={`/app/gate?po=${po.id}`}>Record what arrived</Link> : undefined}
        >
          {[po.promisedDate && `Promised for ${fmtDate(po.promisedDate)}.`, po.millNote, po.status === "part_received" && `${po.receipts.reduce((a, r) => a + r.received - r.rejected, 0)} ${po.unit} accepted so far.`].filter(Boolean).join(" ")}
        </Notice>
      )}
      {po.status === "sent" && approver && !hasFeature(user.factory, "goodsIn") && (
        <Notice title="Waiting for the fabric to arrive" actions={<form action={setPOStatus.bind(null, po.id, "received")}><Submit pending="Saving…">Mark received</Submit></form>} />
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <form action={updatePO.bind(null, po.id)} className="panel h-fit">
          {po.aiNotes && (
            <div className="border-b border-line p-5">
              <EngineBadge notes={po.aiNotes} />
            </div>
          )}
          <fieldset disabled={!editable} className="min-w-0">
            <FieldGroup title="Mill" hint="Pick a saved mill, or type a name.">
              <div>
                <label className="label" htmlFor="millId">Saved mill</label>
                <select id="millId" name="millId" defaultValue={po.millId ?? ""} className="input">
                  <option value="">Not linked</option>
                  {mills.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="millName">Mill name</label>
                <input id="millName" name="millName" defaultValue={po.millName ?? ""} className="input" />
              </div>
            </FieldGroup>

            <FieldGroup title="Material" hint={po.item ? `Catalogue code ${po.item.sku}` : undefined}>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="fabric">Material</label>
                <input id="fabric" name="fabric" defaultValue={po.fabric} className="input" required />
              </div>
              <div>
                <label className="label" htmlFor="color">Colour</label>
                <input id="color" name="color" defaultValue={po.color ?? ""} className="input" />
              </div>
              <div>
                <label className="label" htmlFor="gsm">GSM</label>
                <input id="gsm" name="gsm" type="number" defaultValue={po.gsm ?? ""} className="input num" />
              </div>
            </FieldGroup>

            <FieldGroup title="Quantity and rate">
              <div className="grid grid-cols-[1fr_90px] gap-2">
                <div>
                  <label className="label" htmlFor="quantity">Quantity</label>
                  <input id="quantity" name="quantity" type="number" step="0.01" min={0} defaultValue={po.quantity} className="input num" />
                </div>
                <div>
                  <label className="label" htmlFor="unit">Unit</label>
                  <select id="unit" name="unit" defaultValue={po.unit} className="input">
                    <option value="m">m</option><option value="kg">kg</option><option value="pcs">pcs</option><option value="cone">cones</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="label" htmlFor="rate">Rate, ₹ per {po.unit}</label>
                <input id="rate" name="rate" type="number" step="0.01" min={0} defaultValue={fromMinor(po.rateMinor) ?? ""} className="input num" />
              </div>
            </FieldGroup>

            <FieldGroup title="Delivery">
              <div>
                <label className="label" htmlFor="needBy">Need by</label>
                <input id="needBy" name="needBy" type="date" defaultValue={isoDate(po.needBy)} className="input num" />
              </div>
              <div>
                <label className="label" htmlFor="saleOrderId">For sale order</label>
                <select id="saleOrderId" name="saleOrderId" defaultValue={po.saleOrderId ?? ""} className="input">
                  <option value="">None</option>
                  {orders.map((o) => <option key={o.id} value={o.id}>{o.number} · {o.styleName}</option>)}
                </select>
              </div>
            </FieldGroup>

            <FieldGroup title="Notes to the mill">
              <div className="sm:col-span-2">
                <label className="label" htmlFor="notes">Shown on the PO you send</label>
                <textarea id="notes" name="notes" rows={3} defaultValue={po.notes ?? ""} className="input" />
              </div>
            </FieldGroup>
          </fieldset>

          {editable && (
            <div className="flex justify-end border-t border-line px-5 py-4">
              <Submit pending="Saving…">Save changes</Submit>
            </div>
          )}
          {po.rawInput && (
            <details className="border-t border-line px-5 py-4 text-sm">
              <summary className="cursor-pointer text-xs font-medium text-muted">Show the original note</summary>
              <p className="mt-3 whitespace-pre-wrap rounded-xl bg-raised p-3 text-ink">{po.rawInput}</p>
            </details>
          )}
        </form>

        <section className="panel h-fit">
          <dl className="divide-y divide-line">
            <div className="px-5 py-4">
              <dt className="text-xs font-medium text-muted">Quantity</dt>
              <dd className="mt-1"><span className="num font-display text-2xl font-semibold">{po.quantity.toLocaleString("en-IN")}</span> <span className="text-sm text-muted">{po.unit}</span></dd>
            </div>
            <div className="px-5 py-4">
              <dt className="text-xs font-medium text-muted">Rate</dt>
              <dd className="num mt-1 text-base font-medium">{po.rateMinor != null ? `${fmtMoney(po.rateMinor)} per ${po.unit}` : "Not set"}</dd>
            </div>
            <div className="px-5 py-4">
              <dt className="text-xs font-medium text-muted">PO value</dt>
              <dd className="num mt-1 text-base font-medium">{fmtMoney(total)}</dd>
            </div>
            <div className="px-5 py-4">
              <dt className="text-xs font-medium text-muted">Need by</dt>
              <dd className="mt-1 flex flex-wrap items-center gap-2">
                <span className="num text-base font-medium">{fmtDate(po.needBy)}</span>
                <DaysLeft date={po.needBy} done={closed} />
              </dd>
            </div>
            {po.approvedAt && (
              <div className="px-5 py-4">
                <dt className="text-xs font-medium text-muted">Approved</dt>
                <dd className="num mt-1 text-sm">{fmtDate(po.approvedAt)}</dd>
              </div>
            )}
          </dl>
        </section>
      </div>
    </>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { canApprove, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, fmtMoney, fromMinor, isoDate, parseSizes, sizesToText } from "@/lib/format";
import { Crumbs, DaysLeft, EngineBadge, FieldGroup, Notice, Panel, ProgressBar, Status, Steps } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { hasFeature } from "@/lib/features";
import { draftMissing, setUpStyle } from "../../factory-actions";
import { Submit } from "@/components/submit";
import { approveOrder, createLot, deleteDraftOrder, draftPOForOrder, setOrderStatus, updateOrder } from "../../actions";

const FLOW = ["draft", "approved", "in_production", "dispatched"];
const SOURCE: Record<string, string> = { whatsapp: "WhatsApp", paste: "a pasted message", image: "a PO photo", voice: "a voice note", manual: "manual entry" };

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const o = await db.saleOrder.findFirst({
    where: { id, factoryId: user.factoryId },
    include: { purchaseOrders: { orderBy: { createdAt: "desc" } }, lots: { orderBy: { createdAt: "asc" } } },
  });
  if (!o) notFound();
  const buyers = await db.buyer.findMany({ where: { factoryId: user.factoryId }, orderBy: { name: "asc" } });
  const planning = hasFeature(user.factory, "materials");
  const styles = planning ? await db.style.findMany({ where: { factoryId: user.factoryId }, orderBy: { name: "asc" }, select: { id: true, code: true, name: true } }) : [];
  const sizes = parseSizes(o.sizes);
  const sizeSum = sizes.reduce((a, s) => a + s.qty, 0);
  const approver = canApprove(user);
  const editable = o.status === "draft" || approver;
  const planned = o.lots.reduce((a, l) => a + l.targetQty, 0);
  const packed = o.lots.reduce((a, l) => a + l.packed, 0);
  const save = updateOrder.bind(null, o.id);
  const n = (v: number) => v.toLocaleString("en-IN");
  const closed = o.status === "dispatched" || o.status === "cancelled";

  return (
    <>
      <Crumbs items={[{ href: "/app/orders", label: "Orders" }, { label: o.number }]} />
      <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xl font-semibold leading-tight">
            <span className="num">{o.number}</span>
            <span>{o.styleName}</span>
            <Status value={o.status} />
          </h1>
          <p className="mt-1 text-sm text-muted">
            {o.buyerName ?? "No buyer yet"} · from {SOURCE[o.source] ?? o.source} · created {fmtDate(o.createdAt)}
          </p>
        </div>
      </div>

      {o.status === "cancelled" ? (
        <Notice tone="danger" title="This order is cancelled">Nothing more will be produced or shipped against it.</Notice>
      ) : (
        <Steps steps={["Draft", "Approved", "In production", "Dispatched"]} current={FLOW.indexOf(o.status)} />
      )}

      {o.status === "draft" && (
        <Notice
          tone="warn"
          title="Waiting for approval"
          actions={
            approver ? (
              <>
                <form action={deleteDraftOrder.bind(null, o.id)}><button className="btn-danger">Delete draft</button></form>
                <form action={approveOrder.bind(null, o.id)}><Submit pending="Approving…">Approve order</Submit></form>
              </>
            ) : undefined
          }
        >
          {approver ? "Check the details below and save any corrections, then approve. Nothing is issued until you do." : "An owner or manager must approve this order."}
        </Notice>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <form action={save} className="panel h-fit">
          {(o.aiNotes || o.aiConfidence != null) && (
            <div className="space-y-2 border-b border-line p-5">
              <EngineBadge notes={o.aiNotes} />
              {o.aiConfidence != null && <p className="text-xs text-muted">AI confidence: <span className="num">{Math.round(o.aiConfidence * 100)}%</span></p>}
            </div>
          )}
          <fieldset disabled={!editable} className="min-w-0">
            <FieldGroup title="Buyer" hint="Pick a saved buyer, or type a name.">
              <div>
                <label className="label" htmlFor="buyerId">Saved buyer</label>
                <select id="buyerId" name="buyerId" defaultValue={o.buyerId ?? ""} className="input">
                  <option value="">Not linked</option>
                  {buyers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="buyerName">Buyer name</label>
                <input id="buyerName" name="buyerName" defaultValue={o.buyerName ?? ""} className="input" />
              </div>
            </FieldGroup>

            <FieldGroup title="Garment">
              <div>
                <label className="label" htmlFor="styleName">Style name</label>
                <input id="styleName" name="styleName" defaultValue={o.styleName} className="input" required />
              </div>
              {planning && (
                <div>
                  <label className="label" htmlFor="styleId">Style and bill of materials</label>
                  <select key={o.styleId} id="styleId" name="styleId" defaultValue={o.styleId ?? ""} className="input">
                    <option value="">{o.status === "draft" ? "Set up when approved" : "None"}</option>
                    {styles.map((s) => <option key={s.id} value={s.id}>{s.code} {s.name}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="label" htmlFor="garmentType">Garment type</label>
                <input id="garmentType" name="garmentType" defaultValue={o.garmentType ?? ""} className="input" placeholder="shirt, t-shirt, kurta…" />
              </div>
              <div>
                <label className="label" htmlFor="fabric">Fabric</label>
                <input id="fabric" name="fabric" defaultValue={o.fabric ?? ""} className="input" />
              </div>
              <div>
                <label className="label" htmlFor="color">Colour</label>
                <input id="color" name="color" defaultValue={o.color ?? ""} className="input" />
              </div>
            </FieldGroup>

            <FieldGroup title="Quantity" hint="Sizes should add up to the total.">
              <div>
                <label className="label" htmlFor="sizes">Sizes, like S:80 M:160 L:160</label>
                <input id="sizes" name="sizes" defaultValue={sizesToText(sizes)} className="input font-mono" />
              </div>
              <div>
                <label className="label" htmlFor="quantity">Total pieces</label>
                <input id="quantity" name="quantity" type="number" min={0} defaultValue={o.quantity} className="input num" />
              </div>
              {sizes.length > 0 && (
                <div className="sm:col-span-2">
                  <ul className="flex flex-wrap gap-2">
                    {sizes.map((s) => (
                      <li key={s.size} className="rounded-xl border border-line px-3 py-1.5 text-center">
                        <span className="block text-[11px] text-muted">{s.size}</span>
                        <span className="num text-sm font-medium">{n(s.qty)}</span>
                      </li>
                    ))}
                    <li className={`rounded-xl px-3 py-1.5 text-center ${sizeSum === o.quantity ? "bg-ok-bg text-ok" : "bg-danger-bg text-danger"}`}>
                      <span className="block text-[11px]">Sizes total</span>
                      <span className="num text-sm font-medium">{n(sizeSum)}</span>
                    </li>
                  </ul>
                  {sizeSum !== o.quantity && <p className="mt-2 text-xs text-danger">Sizes add up to {n(sizeSum)}, but the total says {n(o.quantity)}. Correct one of them.</p>}
                </div>
              )}
            </FieldGroup>

            <FieldGroup title="Delivery and price">
              <div>
                <label className="label" htmlFor="shipDate">Ship date</label>
                <input id="shipDate" name="shipDate" type="date" defaultValue={isoDate(o.shipDate)} className="input num" />
              </div>
              <div className="grid grid-cols-[1fr_90px] gap-2">
                <div>
                  <label className="label" htmlFor="unitPrice">Price per piece</label>
                  <input id="unitPrice" name="unitPrice" type="number" step="0.01" min={0} defaultValue={fromMinor(o.unitPriceMinor) ?? ""} className="input num" />
                </div>
                <div>
                  <label className="label" htmlFor="currency">Currency</label>
                  <input id="currency" name="currency" defaultValue={o.currency} className="input" />
                </div>
              </div>
            </FieldGroup>

            <FieldGroup title="Notes">
              <div className="sm:col-span-2">
                <label className="label" htmlFor="notes">Anything the floor or the buyer should know</label>
                <textarea id="notes" name="notes" rows={3} defaultValue={o.notes ?? ""} className="input" />
              </div>
            </FieldGroup>
          </fieldset>

          {editable && (
            <div className="flex items-center justify-end gap-3 border-t border-line px-5 py-4">
              <Submit pending="Saving…">Save changes</Submit>
            </div>
          )}
          {o.rawInput && (
            <details className="border-t border-line px-5 py-4 text-sm">
              <summary className="cursor-pointer text-xs font-medium text-muted">Show the original message from the buyer</summary>
              <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-raised p-3 font-sans text-ink">{o.rawInput}</pre>
            </details>
          )}
        </form>

        <div className="space-y-6">
          <section className="panel">
            <dl className="divide-y divide-line">
              <div className="px-5 py-4">
                <dt className="text-xs font-medium text-muted">Quantity</dt>
                <dd className="mt-1"><span className="num font-display text-2xl font-semibold">{n(o.quantity)}</span> <span className="text-sm text-muted">pcs</span></dd>
              </div>
              <div className="px-5 py-4">
                <dt className="text-xs font-medium text-muted">Ship date</dt>
                <dd className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="num text-base font-medium">{fmtDate(o.shipDate)}</span>
                  <DaysLeft date={o.shipDate} done={closed} />
                </dd>
              </div>
              <div className="px-5 py-4">
                <dt className="text-xs font-medium text-muted">Order value</dt>
                <dd className="num mt-1 text-base font-medium">{fmtMoney(o.unitPriceMinor != null ? o.unitPriceMinor * o.quantity : null, o.currency)}</dd>
              </div>
              {o.approvedAt && (
                <div className="px-5 py-4">
                  <dt className="text-xs font-medium text-muted">Approved</dt>
                  <dd className="num mt-1 text-sm">{fmtDate(o.approvedAt)}</dd>
                </div>
              )}
            </dl>
            {approver && ["approved", "in_production", "dispatched"].includes(o.status) && hasFeature(user.factory, "invoicing") && (
              <div className="border-t border-line p-4"><Link href={`/app/money?order=${o.id}`} className="btn-ghost w-full">Make a GST invoice</Link></div>
            )}
            {approver && o.status !== "draft" && o.status !== "cancelled" && (
              <form action={setOrderStatus.bind(null, o.id, "cancelled")} className="border-t border-line p-4">
                <button className="btn-danger w-full">Cancel order</button>
              </form>
            )}
          </section>

          <Panel title={planning ? "Materials ordered" : "Fabric"}>
            {o.purchaseOrders.length === 0 ? (
              <p className="px-5 pt-4 text-sm text-muted">Nothing ordered yet.</p>
            ) : (
              <ul className="p-2">
                {o.purchaseOrders.map((p) => (
                  <li key={p.id}>
                    <Link href={`/app/purchase-orders/${p.id}`} className="flex items-center justify-between gap-3 rounded-xl p-3 text-sm hover:bg-raised">
                      <span className="min-w-0">
                        <span className="num font-medium">{p.number}</span>
                        <span className="block truncate text-xs text-muted"><span className="num">{n(p.quantity)}</span> {p.unit} {p.fabric} · {p.millName ?? "no mill yet"}</span>
                      </span>
                      <Status value={p.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {planning && ["approved", "in_production"].includes(o.status) ? (
              <div className="space-y-2 p-4">
                {o.styleId ? (
                  <ActionForm action={draftMissing.bind(null, o.id)} submit="Draft POs for what is short" pending="Working it out…" className="" buttonClass="btn-ghost w-full" footer={<Link href={`/app/styles/${o.styleId}`} className="text-sm text-link hover:underline">See the bill of materials</Link>} />
                ) : (
                  <ActionForm action={setUpStyle.bind(null, o.id)} submit="Set up its bill of materials" className="" buttonClass="btn-ghost w-full" />
                )}
              </div>
            ) : (
              <form action={draftPOForOrder.bind(null, o.id)} className="p-4">
                <Submit className="btn-ghost w-full" pending="Calculating fabric…">Draft a mill PO for this order</Submit>
              </form>
            )}
          </Panel>

          <Panel title="Production" action={<span className="text-xs text-muted"><span className="num">{n(packed)}</span> of <span className="num">{n(o.quantity)}</span> packed</span>}>
            <div className="px-5 pt-4"><ProgressBar value={packed} max={o.quantity} /></div>
            {o.lots.length === 0 ? (
              <p className="px-5 pt-3 text-sm text-muted">No lots started yet.</p>
            ) : (
              <ul className="space-y-3 px-5 pt-4 text-sm">
                {o.lots.map((l) => (
                  <li key={l.id}>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <Link href={`/app/lots/${l.id}`} className="num text-xs font-medium hover:underline">{l.number}</Link>
                      <Status value={l.stage} />
                    </div>
                    <ProgressBar value={l.packed} max={l.targetQty} />
                    <p className="mt-1 text-xs text-muted">Packed <span className="num">{n(l.packed)}</span> of <span className="num">{n(l.targetQty)}</span></p>
                  </li>
                ))}
              </ul>
            )}
            <p className="px-5 pb-4 pt-3 text-xs text-muted"><span className="num">{n(planned)}</span> of <span className="num">{n(o.quantity)}</span> pieces planned into lots</p>
            {approver && ["approved", "in_production"].includes(o.status) && planned < o.quantity && (
              <form action={createLot.bind(null, o.id)} className="flex items-end gap-2 border-t border-line p-4">
                <div className="min-w-0 flex-1">
                  <label className="label" htmlFor="lot-qty">Pieces in the new lot</label>
                  <input id="lot-qty" name="qty" type="number" min={1} max={o.quantity - planned} defaultValue={o.quantity - planned} className="input num" />
                </div>
                <Submit className="btn shrink-0" pending="Starting…">Start lot</Submit>
              </form>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { canApprove } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtMoney, fromMinor, timeAgo } from "@/lib/format";
import { openModule } from "@/lib/gate";
import { batches } from "@/lib/stock";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, qty, Table, words } from "@/components/fields";
import { Crumbs, PageHeader, Panel } from "@/components/ui";
import { countStock, issueStock, returnStock, saveItem, transferStock } from "../../factory-actions";
import { KIND_OPTIONS, UNIT_OPTIONS } from "../options";

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await openModule("materials");
  const { id } = await params;
  const f = user.factoryId;
  const item = await db.item.findFirst({ where: { id, factoryId: f } });
  if (!item) notFound();
  const [rows, moves, stores, lots, mills] = await Promise.all([
    batches(f, item.id),
    db.stockMove.findMany({ where: { itemId: item.id, factoryId: f }, include: { store: true, lot: true }, orderBy: { createdAt: "desc" }, take: 60 }),
    db.store.findMany({ where: { factoryId: f }, orderBy: { name: "asc" } }),
    db.lot.findMany({ where: { factoryId: f, stage: { not: "dispatched" } }, include: { saleOrder: { select: { styleName: true } } }, orderBy: { createdAt: "asc" } }),
    db.mill.findMany({ where: { factoryId: f }, orderBy: { name: "asc" } }),
  ]);
  const storeName = new Map(stores.map((s) => [s.id, s.name]));
  const total = rows.reduce((a, r) => a + r.qty, 0);
  const from = rows.map((r) => ({ value: `${r.storeId}|${r.batch ?? ""}`, label: `${storeName.get(r.storeId)}${r.batch ? `, batch ${r.batch}` : ""}: ${qty(r.qty)} ${item.unit}` }));
  const lotOptions = lots.map((l) => ({ value: l.id, label: `${l.number} ${l.saleOrder.styleName}` }));
  const hidden = <input type="hidden" name="itemId" value={item.id} />;
  const finished = item.kind === "finished";

  return (
    <>
      <Crumbs items={[{ href: "/app/stock", label: "Stock" }, { label: item.sku }]} />
      <PageHeader title={item.name} subtitle={`${words(item.kind)}, ${item.sku}. ${qty(total)} ${item.unit} in stock.`} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Panel title="Where it is">
            <Table head={["Store", "Batch", "Quantity"]} right={[2]} empty="None in stock. Receive it at Gate entry, or enter an opening count." rows={rows.map((r) => [storeName.get(r.storeId), r.batch ? <Link key="b" className="num hover:underline" href={`/app/trace?q=${encodeURIComponent(r.batch)}`}>{r.batch}</Link> : "None", `${qty(r.qty)} ${item.unit}`])} />
          </Panel>
          <Panel title="Movements">
            <Table head={["When", "What", "Store", "Batch", "Lot", "Quantity", "By"]} right={[5]} empty="No movements yet." rows={moves.map((m) => [timeAgo(m.createdAt), words(m.kind), m.store.name, m.batch, m.lot ? <Link key="l" href={`/app/lots/${m.lot.id}`} className="num hover:underline">{m.lot.number}</Link> : "", `${m.qty > 0 ? "+" : ""}${qty(m.qty)}`, m.byName])} />
          </Panel>
        </div>
        <div className="space-y-6">
          {!finished && (
            <Panel title="Issue to a lot">
              {from.length && lotOptions.length ? (
                <ActionForm action={issueStock} submit="Issue">
                  {hidden}
                  <Pick label="Take from" name="from" options={from} wide />
                  <Pick label="For lot" name="lotId" options={lotOptions} wide />
                  <Field label={`Quantity, ${item.unit}`} name="qty" type="number" required wide />
                </ActionForm>
              ) : <p className="p-5 text-sm text-muted">{from.length ? "Start a lot first." : "Nothing in stock to issue."}</p>}
            </Panel>
          )}
          {!finished && lotOptions.length > 0 && (
            <Panel title="Return from a lot">
              <ActionForm action={returnStock} submit="Return" buttonClass="btn-ghost">
                {hidden}
                <Pick label="From lot" name="lotId" options={lotOptions} wide />
                <Field label={`Quantity, ${item.unit}`} name="qty" type="number" required wide />
              </ActionForm>
            </Panel>
          )}
          {from.length > 0 && stores.length > 1 && (
            <Panel title="Move to another store">
              <ActionForm action={transferStock} submit="Move" buttonClass="btn-ghost">
                {hidden}
                <Pick label="Take from" name="from" options={from} wide />
                <Pick label="To" name="toStoreId" options={stores.map((s) => ({ value: s.id, label: s.name }))} />
                <Field label="Quantity" name="qty" type="number" required />
              </ActionForm>
            </Panel>
          )}
          {canApprove(user) && (
            <Panel title="Opening stock or recount">
              {stores.length ? (
                <ActionForm action={countStock} submit="Save count" buttonClass="btn-ghost">
                  {hidden}
                  <Pick label="Store" name="storeId" options={stores.map((s) => ({ value: s.id, label: s.name }))} />
                  <Field label="Batch" name="batch" hint="Leave empty if none" />
                  <Field label={`Counted, ${item.unit}`} name="counted" type="number" required />
                  <Field label="Reason" name="note" />
                </ActionForm>
              ) : <p className="p-5 text-sm text-muted"><Link className="underline" href="/app/stock">Add a store</Link> first.</p>}
            </Panel>
          )}
          <Panel title="Item details">
            <ActionForm action={saveItem} submit="Save" keep buttonClass="btn-ghost">
              <input type="hidden" name="id" value={item.id} />
              <Field label="Code" name="sku" defaultValue={item.sku} required />
              <Field label="Name" name="name" defaultValue={item.name} required />
              <Pick label="Kind" name="kind" options={KIND_OPTIONS} defaultValue={item.kind} />
              <Pick label="Kept in" name="unit" options={UNIT_OPTIONS} defaultValue={item.unit} />
              <Field label="Colour" name="color" defaultValue={item.color ?? ""} />
              <Field label="GSM" name="gsm" type="number" defaultValue={item.gsm ?? ""} />
              <Field label="HSN" name="hsn" defaultValue={item.hsn ?? ""} />
              <Field label="Usual rate, ₹" name="rate" type="number" defaultValue={fromMinor(item.rateMinor) ?? ""} hint={item.rateMinor == null ? "Needed for costing" : fmtMoney(item.rateMinor)} />
              <Field label="Reorder below" name="reorderLevel" type="number" defaultValue={item.reorderLevel} />
              <Pick label="Usual mill" name="millId" empty="None" defaultValue={item.millId ?? ""} options={mills.map((m) => ({ value: m.id, label: m.name }))} />
            </ActionForm>
          </Panel>
        </div>
      </div>
    </>
  );
}

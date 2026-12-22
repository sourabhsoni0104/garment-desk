import Link from "next/link";
import { canApprove } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtMoney } from "@/lib/format";
import { openModule } from "@/lib/gate";
import { onHand } from "@/lib/stock";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, Pill, qty, Table, words } from "@/components/fields";
import { PageHeader, Panel, Stat, StatBar } from "@/components/ui";
import { addStore, saveItem } from "../factory-actions";
import { KIND_OPTIONS, UNIT_OPTIONS } from "./options";

export const metadata = { title: "Stock" };

export default async function Stock({ searchParams }: { searchParams: Promise<{ kind?: string; q?: string }> }) {
  const user = await openModule("materials");
  const sp = await searchParams;
  const f = user.factoryId;
  const [items, stock, stores, mills, value] = await Promise.all([
    db.item.findMany({ where: { factoryId: f }, include: { mill: { select: { name: true } } }, orderBy: [{ kind: "asc" }, { sku: "asc" }] }),
    onHand(f),
    db.store.findMany({ where: { factoryId: f }, orderBy: { name: "asc" } }),
    db.mill.findMany({ where: { factoryId: f }, orderBy: { name: "asc" } }),
    db.stockMove.groupBy({ by: ["itemId", "rateMinor"], where: { factoryId: f }, _sum: { qty: true } }),
  ]);
  const approver = canApprove(user);
  // Each batch is valued at what was paid for it; rows with no rate are counted separately, not guessed.
  const worth = new Map<string, number>();
  for (const v of value) worth.set(v.itemId, (worth.get(v.itemId) ?? 0) + (v.rateMinor ?? 0) * (v._sum.qty ?? 0));
  const q = sp.q?.toLowerCase().slice(0, 60) ?? "";
  const shown = items.filter((i) => (!sp.kind || i.kind === sp.kind) && (!q || `${i.sku} ${i.name}`.toLowerCase().includes(q)));
  const low = items.filter((i) => i.reorderLevel > 0 && (stock.get(i.id) ?? 0) < i.reorderLevel);

  return (
    <>
      <PageHeader title="Stock" subtitle="Fabric, thread, trims, packing and finished pieces, by store and batch.">
        <a href="/api/export/report?name=stock" className="btn-ghost">Download CSV</a>
      </PageHeader>
      <StatBar>
        <Stat label="Items" value={items.length} />
        <Stat label="Below reorder level" value={low.length} />
        {approver ? <Stat label="Stock value at cost" value={fmtMoney(Math.round([...worth.values()].reduce((a, b) => a + b, 0)))} /> : <Stat label="In stock" value={items.filter((i) => (stock.get(i.id) ?? 0) > 0).length} />}
        <Stat label="Stores" value={stores.length} />
      </StatBar>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title="Catalogue" className="h-fit">
          <form className="flex flex-wrap gap-2 p-4">
            <input name="q" defaultValue={sp.q} className="input w-auto flex-1" placeholder="Search code or name" aria-label="Search items" />
            <select name="kind" defaultValue={sp.kind ?? ""} className="input w-auto" aria-label="Kind"><option value="">All kinds</option>{KIND_OPTIONS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>
            <button className="btn-ghost">Show</button>
          </form>
          <Table
            head={["Item", "Kind", "Usual mill", "In stock", ""]}
            right={[3]}
            empty="Nothing here yet. Add an item, or approve an order and its materials will be added for you."
            rows={shown.map((i) => {
              const have = stock.get(i.id) ?? 0;
              return [
                <Link key="n" href={`/app/stock/${i.id}`} className="block hover:underline"><span className="font-medium">{i.name}</span><span className="num block text-xs text-muted">{i.sku}</span></Link>,
                words(i.kind), i.mill?.name ?? <span key="m" className="text-muted">None</span>, `${qty(have)} ${i.unit}`,
                i.reorderLevel > 0 && have < i.reorderLevel ? <Pill key="l" tone="danger">Low</Pill> : null,
              ];
            })}
          />
        </Panel>
        <div className="space-y-6">
          <Panel title="Add an item">
            <ActionForm action={saveItem} submit="Add item">
              <Field label="Code" name="sku" placeholder="DNM-12" required maxLength={40} />
              <Field label="Name" name="name" placeholder="Indigo denim 12oz" required />
              <Pick label="Kind" name="kind" options={KIND_OPTIONS} />
              <Pick label="Kept in" name="unit" options={UNIT_OPTIONS} />
              <Field label="Colour" name="color" />
              <Field label="HSN" name="hsn" inputMode="numeric" maxLength={8} />
              <Field label="Usual rate, ₹" name="rate" type="number" />
              <Field label="Reorder below" name="reorderLevel" type="number" />
              <Pick label="Usual mill" name="millId" empty="None" options={mills.map((m) => ({ value: m.id, label: m.name }))} wide />
            </ActionForm>
          </Panel>
          {approver && (
            <Panel title="Stores">
              {stores.length > 0 && <ul className="px-5 pt-4 text-sm">{stores.map((s) => <li key={s.id} className="flex justify-between py-1"><span>{s.name}</span><span className="text-muted">{s.plant}</span></li>)}</ul>}
              <ActionForm action={addStore} submit="Add store" buttonClass="btn-ghost">
                <Field label="Store name" name="name" placeholder="Trim room" required />
                <Field label="Plant" name="plant" placeholder="Unit 1" />
              </ActionForm>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

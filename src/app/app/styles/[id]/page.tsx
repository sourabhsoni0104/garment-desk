import Link from "next/link";
import { notFound } from "next/navigation";
import { canApprove } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtMoney, fromMinor } from "@/lib/format";
import { openModule } from "@/lib/gate";
import { costPerPiece } from "@/lib/planning";
import { ActionForm } from "@/components/action-form";
import { Area, Field, Pick, Pill, qty, Table } from "@/components/fields";
import { Crumbs, PageHeader, Panel } from "@/components/ui";
import { removeBomLine, saveBomLine, saveStyle } from "../../factory-actions";

export default async function StylePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await openModule("materials");
  const { id } = await params;
  const f = user.factoryId;
  const s = await db.style.findFirst({ where: { id, factoryId: f }, include: { bom: { include: { item: true } }, saleOrders: { include: { lots: { include: { stockMoves: true } } }, orderBy: { createdAt: "desc" }, take: 20 } } });
  if (!s) notFound();
  const items = await db.item.findMany({ where: { factoryId: f, kind: { not: "finished" } }, orderBy: { name: "asc" } });
  const approver = canApprove(user);
  const c = costPerPiece(s.bom.map((b) => ({ ...b, rateMinor: b.item.rateMinor })), s.labourMinor, s.overheadMinor, s.marginPct);

  return (
    <>
      <Crumbs items={[{ href: "/app/styles", label: "Styles" }, { label: s.code }]} />
      <PageHeader title={s.name} subtitle={`${s.code}${s.garmentType ? `, ${s.garmentType}` : ""}. Tech pack version ${s.techPackVersion}.`} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Panel title="Materials for one piece">
            <Table
              head={["Material", "Per piece", "Wastage", ...(approver ? ["Cost"] : []), ""]}
              right={approver ? [1, 2, 3] : [1, 2]}
              empty="No materials yet. Add the fabric first."
              rows={s.bom.map((b) => [
                <Link key="i" href={`/app/stock/${b.itemId}`} className="block hover:underline"><span className="font-medium">{b.item.name}</span><span className="num block text-xs text-muted">{b.item.sku}</span></Link>,
                `${qty(b.qtyPer)} ${b.item.unit}`, `${b.wastagePct}%`,
                ...(approver ? [b.item.rateMinor == null ? <Pill key="r" tone="warn">No rate</Pill> : fmtMoney(Math.round(b.qtyPer * (1 + b.wastagePct / 100) * b.item.rateMinor))] : []),
                <ActionForm key="x" action={removeBomLine.bind(null, b.id)} submit="Remove" className="" buttonClass="text-xs text-danger hover:underline" />,
              ])}
            />
            <ActionForm action={saveBomLine.bind(null, s.id)} submit="Add or change" className="grid gap-3 border-t border-line p-5 sm:grid-cols-3" buttonClass="btn-ghost">
              <Pick label="Material" name="itemId" options={items.map((i) => ({ value: i.id, label: `${i.name} (${i.unit})` }))} />
              <Field label="Quantity per piece" name="qtyPer" type="number" required />
              <Field label="Wastage, %" name="wastagePct" type="number" defaultValue={user.factory.wastagePct} />
            </ActionForm>
          </Panel>
          {approver && (
            <Panel title="Estimated and actual fabric and trims">
              <Table
                head={["Order", "Pieces", "Estimated material", "Issued so far"]}
                right={[1, 2, 3]}
                empty="No orders use this style yet."
                rows={s.saleOrders.map((o) => {
                  const used = o.lots.flatMap((l) => l.stockMoves).filter((m) => m.kind === "issue" || m.kind === "return").reduce((a, m) => a - m.qty * (m.rateMinor ?? 0), 0);
                  const est = c.material * o.quantity;
                  return [<Link key="o" href={`/app/orders/${o.id}`} className="num hover:underline">{o.number}</Link>, qty(o.quantity), c.missingRates ? "Rates missing" : fmtMoney(est), <span key="u" className={!c.missingRates && used > est ? "text-danger" : ""}>{fmtMoney(Math.round(used))}</span>];
                })}
              />
            </Panel>
          )}
        </div>
        <div className="space-y-6">
          {approver && (
            <Panel title="Cost of one piece">
              <dl className="space-y-2 p-5 text-sm">
                {[["Materials", c.material], ["Labour", s.labourMinor], ["Overhead", s.overheadMinor]].map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted">{k}</dt><dd className="num">{fmtMoney(v as number)}</dd></div>)}
                <div className="flex justify-between border-t border-line pt-2 font-medium"><dt>Cost</dt><dd className="num">{fmtMoney(c.cost)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Price with {s.marginPct}% added</dt><dd className="num">{fmtMoney(c.price)}</dd></div>
              </dl>
              {c.missingRates > 0 && <p className="px-5 pb-5 text-sm text-warn">{c.missingRates} material{c.missingRates === 1 ? " has" : "s have"} no rate, so the real cost is higher.</p>}
            </Panel>
          )}
          <Panel title="Style details">
            <ActionForm action={saveStyle} submit="Save" keep>
              <input type="hidden" name="id" value={s.id} />
              <Field label="Style name" name="name" defaultValue={s.name} required wide />
              <Field label="Garment type" name="garmentType" defaultValue={s.garmentType ?? ""} />
              <Field label="HSN" name="hsn" defaultValue={s.hsn ?? ""} inputMode="numeric" maxLength={8} />
              <Field label="Labour, ₹ per piece" name="labour" type="number" defaultValue={fromMinor(s.labourMinor) ?? 0} />
              <Field label="Overhead, ₹ per piece" name="overhead" type="number" defaultValue={fromMinor(s.overheadMinor) ?? 0} />
              <Field label="Margin, %" name="marginPct" type="number" defaultValue={s.marginPct} />
              <Area label="Tech pack" name="techPack" rows={8} defaultValue={s.techPack ?? ""} placeholder="Measurements, stitch types, label positions, wash" hint="Saving a change starts a new version." />
            </ActionForm>
          </Panel>
        </div>
      </div>
    </>
  );
}

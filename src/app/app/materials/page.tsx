import Link from "next/link";
import { db } from "@/lib/db";
import { fmtDate, fmtMoney } from "@/lib/format";
import { openModule } from "@/lib/gate";
import { materialPlan, millFor } from "@/lib/stock";
import { ActionForm } from "@/components/action-form";
import { Pill, qty, Table } from "@/components/fields";
import { Notice, PageHeader, Panel } from "@/components/ui";
import { draftMissing } from "../factory-actions";

export const metadata = { title: "Materials needed" };

export default async function Materials() {
  const user = await openModule("materials");
  const f = user.factoryId;
  const [plan, mills, noStyle] = await Promise.all([
    materialPlan(f),
    db.mill.findMany({ where: { factoryId: f } }),
    db.saleOrder.findMany({ where: { factoryId: f, status: { in: ["approved", "in_production"] }, styleId: null }, select: { id: true, number: true } }),
  ]);
  // Shortages sorted by the mill that supplies them, so each supplier gets one conversation.
  const groups = new Map<string, { item: (typeof plan)[number]["lines"][number]["item"]; short: number; orders: string[] }[]>();
  for (const { order, lines } of plan) {
    for (const l of lines.filter((x) => x.short > 0)) {
      const key = millFor(l.item, mills)?.name ?? "No supplier yet";
      const list = groups.get(key) ?? [];
      const row = list.find((r) => r.item.id === l.item.id);
      if (row) { row.short += l.short; row.orders.push(order.number); } else list.push({ item: l.item, short: l.short, orders: [order.number] });
      groups.set(key, list);
    }
  }
  return (
    <>
      <PageHeader title="Materials needed" subtitle="Worked out from every open order's bill of materials, less stock and purchases on the way. The earliest ship date gets stock first.">
        {groups.size > 0 && <ActionForm action={draftMissing.bind(null, null)} submit="Draft POs for everything short" pending="Drafting…" className="" />}
      </PageHeader>
      {noStyle.length > 0 && (
        <Notice tone="warn" title={`${noStyle.length} open order${noStyle.length === 1 ? " has" : "s have"} no style, so nothing is planned for ${noStyle.length === 1 ? "it" : "them"}`}>
          {noStyle.map((o, i) => <span key={o.id}>{i > 0 && ", "}<Link className="num underline" href={`/app/orders/${o.id}`}>{o.number}</Link></span>)}
        </Notice>
      )}
      <div className="space-y-6">
        {[...groups].map(([mill, rows]) => (
          <Panel key={mill} title={`To buy: ${mill}`}>
            <Table head={["Material", "For", "Short by", "Value"]} right={[2, 3]} empty="" rows={rows.map((r) => [<Link key="i" href={`/app/stock/${r.item.id}`} className="font-medium hover:underline">{r.item.name}</Link>, <span key="o" className="num">{r.orders.join(", ")}</span>, `${qty(r.short)} ${r.item.unit}`, r.item.rateMinor ? fmtMoney(Math.round(r.item.rateMinor * r.short)) : "No rate"])} />
          </Panel>
        ))}
        {plan.map(({ order, lines }) => (
          <Panel key={order.id} title={`${order.number} ${order.styleName}`} action={<span className="text-xs text-muted">{qty(order.quantity)} pcs, ships {fmtDate(order.shipDate)}</span>}>
            <Table
              head={["Material", "Needed", "Issued", "From stock", "On the way", "Status"]}
              right={[1, 2, 3, 4]}
              empty="This style has no materials yet."
              rows={lines.map((l) => [l.item.name, `${qty(l.need)} ${l.item.unit}`, qty(l.issued), qty(l.fromStock), qty(l.fromIncoming), l.short > 0 ? <Pill key="s" tone="danger">Short {qty(l.short)}</Pill> : l.fromIncoming > 0 ? <Pill key="s" tone="info">Ordered</Pill> : <Pill key="s" tone="ok">Ready</Pill>])}
            />
          </Panel>
        ))}
        {plan.length === 0 && <Panel title="Nothing to plan"><p className="p-5 text-sm text-muted">Approve an order and its fabric, thread and trims will be listed here.</p></Panel>}
      </div>
    </>
  );
}

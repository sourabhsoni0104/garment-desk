import Link from "next/link";
import { db } from "@/lib/db";
import { fmtDate, fromMinor } from "@/lib/format";
import { indiaDay } from "@/lib/gst";
import { openModule } from "@/lib/gate";
import { qty, Table } from "@/components/fields";
import { PageHeader, Panel } from "@/components/ui";
import { GateForm } from "./gate-form";

export const metadata = { title: "Gate entry" };

export default async function Gate({ searchParams }: { searchParams: Promise<{ po?: string }> }) {
  const user = await openModule("goodsIn");
  const { po } = await searchParams;
  const f = user.factoryId;
  const [pos, stores, grns] = await Promise.all([
    db.purchaseOrder.findMany({ where: { factoryId: f, status: { in: ["approved", "sent", "part_received"] } }, include: { receipts: true }, orderBy: { needBy: "asc" } }),
    db.store.findMany({ where: { factoryId: f, name: { not: "Finished goods" } }, orderBy: { name: "asc" } }),
    db.goodsReceipt.findMany({ where: { factoryId: f }, include: { po: true, item: true }, orderBy: { createdAt: "desc" }, take: 40 }),
  ]);
  return (
    <>
      <PageHeader title="Gate entry" subtitle="Record what arrived against its purchase order. Accepted goods go into stock as a batch you can trace later." />
      <GateForm
        initialPo={po ?? ""}
        today={indiaDay()}
        tolerance={user.factory.rateTolerancePct}
        stores={stores.map((s) => ({ value: s.id, label: s.name }))}
        pos={pos.map((p) => ({ id: p.id, label: `${p.number} ${p.millName ?? ""} ${p.fabric}`, unit: p.unit, rate: fromMinor(p.rateMinor), left: Math.max(0, p.quantity - p.receipts.reduce((a, r) => a + r.received - r.rejected, 0)) }))}
      />
      <Panel title="Recent entries" className="mt-6">
        <Table
          head={["GRN", "PO", "Material", "Batch", "Accepted", "Rejected", "Date"]}
          right={[4, 5]}
          empty="Nothing received yet."
          rows={grns.map((g) => [<span key="n" className="num font-medium">{g.number}</span>, g.po ? <Link key="p" href={`/app/purchase-orders/${g.po.id}`} className="num hover:underline">{g.po.number}</Link> : "", g.item?.name, <Link key="b" href={`/app/trace?q=${encodeURIComponent(g.batch)}`} className="num hover:underline">{g.batch}</Link>, `${qty(g.received - g.rejected)} ${g.item?.unit ?? ""}`, qty(g.rejected), fmtDate(g.createdAt)])}
        />
      </Panel>
      <p className="mt-3 text-xs text-muted">Bills entered here appear in Money and GST. The most a bill rate may exceed its PO is set in Settings ({user.factory.rateTolerancePct}%).</p>
    </>
  );
}

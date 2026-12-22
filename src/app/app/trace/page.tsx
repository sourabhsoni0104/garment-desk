import Link from "next/link";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { openModule } from "@/lib/gate";
import { Pill, qty, Table } from "@/components/fields";
import { PageHeader, Panel } from "@/components/ui";

export const metadata = { title: "Trace a batch" };

/** From one supplier batch to every lot, order and buyer it reached. */
export default async function Trace({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await openModule("quality");
  const q = ((await searchParams).q ?? "").trim().slice(0, 60);
  const f = user.factoryId;
  const [grns, moves] = q
    ? await Promise.all([
        db.goodsReceipt.findMany({ where: { factoryId: f, OR: [{ batch: q }, { number: q.toUpperCase() }] }, include: { po: true, item: true } }),
        db.stockMove.findMany({ where: { factoryId: f, batch: q, lotId: { not: null }, kind: { in: ["issue", "return"] } }, include: { item: true, lot: { include: { saleOrder: { include: { shipments: true } }, qcChecks: true } } } }),
      ])
    : [[], []];
  const lots = new Map<string, { m: (typeof moves)[number]; used: number }>();
  for (const m of moves) lots.set(m.lotId!, { m, used: (lots.get(m.lotId!)?.used ?? 0) - m.qty });
  return (
    <>
      <PageHeader title="Trace a batch" subtitle="Enter a supplier roll, dye lot or GRN number to see where it came from and every order it went into." />
      <form className="mb-6 flex max-w-lg gap-2"><input name="q" defaultValue={q} className="input num" placeholder="GRN-101" aria-label="Batch or GRN number" required /><button className="btn">Trace</button></form>
      {q && (
        <div className="space-y-6">
          <Panel title="Where it came from"><Table head={["GRN", "Mill", "PO", "Material", "Accepted", "Rejected", "Shade", "Date"]} right={[4, 5]} empty={`No receipt has the batch “${q}”.`} rows={grns.map((g) => [<span key="n" className="num">{g.number}</span>, g.po?.millName, g.po ? <Link key="p" href={`/app/purchase-orders/${g.po.id}`} className="num hover:underline">{g.po.number}</Link> : "", g.item?.name, qty(g.received - g.rejected), qty(g.rejected), g.shade, fmtDate(g.createdAt)])} /></Panel>
          <Panel title="Where it went"><Table head={["Lot", "Order", "Buyer", "Used", "Checks", "Shipped"]} right={[3]} empty="This batch has not been issued to any lot." rows={[...lots.values()].filter((x) => x.used > 0).map(({ m, used }) => [<Link key="l" href={`/app/lots/${m.lotId}`} className="num hover:underline">{m.lot!.number}</Link>, <Link key="o" href={`/app/orders/${m.lot!.saleOrderId}`} className="hover:underline"><span className="num">{m.lot!.saleOrder.number}</span> {m.lot!.saleOrder.styleName}</Link>, m.lot!.saleOrder.buyerName, `${qty(used)} ${m.item.unit}`, m.lot!.qcChecks.some((c) => c.result === "fail") ? <Pill key="q" tone="danger">Failed a check</Pill> : m.lot!.qcChecks.length ? <Pill key="q" tone="ok">Passed</Pill> : "None", m.lot!.stage === "dispatched" ? m.lot!.saleOrder.shipments.map((s) => s.number).join(", ") || "Yes" : "Not yet"])} /></Panel>
        </div>
      )}
    </>
  );
}

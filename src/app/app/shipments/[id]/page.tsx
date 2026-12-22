import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, parseSizes } from "@/lib/format";
import { PrintButton } from "@/components/action-form";
import { qty, Table } from "@/components/fields";
import { Crumbs } from "@/components/ui";

export const metadata = { title: "Packing list" };

export default async function PackingList({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const s = await db.shipment.findFirst({ where: { id: (await params).id, factoryId: user.factoryId }, include: { saleOrder: { include: { buyer: true } } } });
  if (!s) notFound();
  const o = s.saleOrder;
  const whole = s.qty === o.quantity;
  const sizes = parseSizes(o.sizes);
  return (
    <>
      <div className="mb-4 flex items-center justify-between print:hidden"><Crumbs items={[{ href: "/app/shipments", label: "Dispatch" }, { label: s.number }]} /><PrintButton /></div>
      <article className="panel max-w-3xl p-6 text-sm sm:p-8 print:border-0 print:p-0">
        <header className="flex justify-between gap-6 border-b border-line pb-4"><div><h1 className="text-xl font-semibold">{user.factory.name}</h1><p className="text-muted">{[user.factory.address, user.factory.city].filter(Boolean).join(", ")}</p></div><div className="text-right"><p className="font-semibold">Packing list</p><p className="num">{s.number}</p><p className="num text-muted">{fmtDate(s.shippedAt)}</p></div></header>
        <p className="mt-4 font-medium">{o.buyer?.name ?? o.buyerName}</p>
        <p className="mb-4 text-muted">{o.buyer?.address}</p>
        <Table head={["Order", "Style", "Colour", "Pieces", "Cartons"]} right={[3, 4]} empty="" rows={[[o.number, o.styleName, o.color, qty(s.qty), s.cartons]]} />
        {whole && sizes.length > 0 && <Table head={sizes.map((x) => x.size)} right={sizes.map((_, i) => i)} empty="" rows={[sizes.map((x) => qty(x.qty))]} />}
        {!whole && <p className="mt-3 text-muted">Part shipment of {qty(o.quantity)} pieces. Write the size count on each carton.</p>}
        <p className="mt-4">{[s.carrier, s.vehicle && `Vehicle ${s.vehicle}`, s.lrNumber && `LR ${s.lrNumber}`].filter(Boolean).join(", ") || "Transport not recorded"}</p>
      </article>
    </>
  );
}

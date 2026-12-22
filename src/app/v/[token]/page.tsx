import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { hasFeature } from "@/lib/features";
import { fmtDate, fmtMoney, isoDate } from "@/lib/format";
import { rateLimit, requestMeta } from "@/lib/security";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, qty, Table } from "@/components/fields";
import { Panel } from "@/components/ui";
import { supplierUpdate } from "./actions";

export const metadata: Metadata = { title: "Your orders", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

export default async function SupplierPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { ip } = await requestMeta();
  if (!/^[\w-]{40,60}$/.test(token) || !(await rateLimit(`portalview:${ip}`, 120, 600)).ok) notFound();
  const mill = await db.mill.findUnique({
    where: { portalToken: token },
    include: { factory: true, purchaseOrders: { where: { status: { in: ["sent", "part_received", "received"] } }, include: { receipts: true }, orderBy: { sentAt: "desc" }, take: 60 }, bills: { where: { status: "open" }, include: { payments: true }, orderBy: { billDate: "desc" }, take: 40 } },
  });
  if (!mill || !hasFeature(mill.factory, "whatsapp")) notFound();
  const open = mill.purchaseOrders.filter((p) => p.status !== "received");
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <header><p className="text-sm text-muted">{mill.factory.name}</p><h1 className="text-2xl font-semibold">Orders for {mill.name}</h1><p className="mt-1 text-sm text-muted">Keep this link private. Anyone who has it can see and update these orders.</p></header>
      {open.length === 0 && <Panel title="No open orders"><p className="p-5 text-sm text-muted">New purchase orders will appear here.</p></Panel>}
      {open.map((p) => (
        <Panel key={p.id} title={`${p.number}: ${p.fabric}`}>
          <p className="px-5 pt-4 text-sm">{qty(p.quantity)} {p.unit}{p.color ? `, ${p.color}` : ""}{p.gsm ? `, ${p.gsm} GSM` : ""}{p.rateMinor != null ? ` at ${fmtMoney(p.rateMinor)} per ${p.unit}` : ""}. Needed by {fmtDate(p.needBy)}.{p.notes ? ` ${p.notes}` : ""}</p>
          {p.receipts.length > 0 && <p className="px-5 pt-1 text-sm text-muted">{qty(p.receipts.reduce((a, r) => a + r.received - r.rejected, 0))} {p.unit} accepted so far.</p>}
          <ActionForm action={supplierUpdate.bind(null, token)} submit="Send update" keep>
            <input type="hidden" name="poId" value={p.id} />
            <Pick label="Status" name="status" defaultValue={p.millStatus ?? "confirmed"} options={[["confirmed", "Confirmed"], ["in_progress", "Being made"], ["dispatched", "Dispatched"], ["rejected", "Cannot supply"]].map(([value, label]) => ({ value, label }))} />
            <Field label="Delivery or dispatch date" name="date" type="date" defaultValue={isoDate(p.promisedDate)} />
            <Field label="Note" name="note" defaultValue={p.millNote ?? ""} wide />
          </ActionForm>
        </Panel>
      ))}
      <Panel title="Your bills"><Table head={["Bill", "Date", "Total", "Paid", "Balance"]} right={[2, 3, 4]} empty="No bills entered yet." rows={mill.bills.map((b) => { const paid = b.payments.reduce((a, x) => a + x.amountMinor, 0); const total = b.taxableMinor + b.gstMinor; return [b.number, fmtDate(b.billDate), fmtMoney(total), fmtMoney(paid), fmtMoney(total - paid)]; })} /></Panel>
    </main>
  );
}

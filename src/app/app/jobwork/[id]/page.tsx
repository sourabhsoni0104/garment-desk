import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { fmtDate, fmtMoney } from "@/lib/format";
import { openModule } from "@/lib/gate";
import { PrintButton } from "@/components/action-form";
import { Table } from "@/components/fields";
import { Crumbs } from "@/components/ui";

export const metadata = { title: "Job work challan" };

export default async function Challan({ params }: { params: Promise<{ id: string }> }) {
  const user = await openModule("jobwork");
  const j = await db.jobWork.findFirst({ where: { id: (await params).id, factoryId: user.factoryId }, include: { lot: true } });
  if (!j) notFound();
  const f = user.factory;
  return (
    <>
      <div className="mb-4 flex items-center justify-between print:hidden"><Crumbs items={[{ href: "/app/jobwork", label: "Job work" }, { label: j.number }]} /><PrintButton /></div>
      <article className="panel max-w-3xl p-6 text-sm sm:p-8 print:border-0 print:p-0">
        <header className="flex justify-between gap-6 border-b border-line pb-4">
          <div><h1 className="text-xl font-semibold">{f.name}</h1><p className="text-muted">{[f.address, f.city, f.pincode].filter(Boolean).join(", ")}</p><p className="num">GSTIN {f.gstin ?? "not set"}</p></div>
          <div className="text-right"><p className="font-semibold">Delivery challan for job work</p><p className="num">{j.number}</p><p className="num text-muted">{fmtDate(j.sentAt)}</p></div>
        </header>
        <p className="mt-4 text-xs text-muted">Sent to</p>
        <p className="font-medium">{j.vendor}</p>
        <p className="num mb-4">{j.vendorGstin ? `GSTIN ${j.vendorGstin}` : "Unregistered"}</p>
        <Table head={["Goods", "HSN", "Process", "Lot", "Pieces", "Value"]} right={[4, 5]} empty="" rows={[[j.description, j.hsn, j.process, j.lot?.number, j.qtySent.toLocaleString("en-IN"), fmtMoney(j.valueMinor)]]} />
        <p className="mt-4">Returnable by {fmtDate(j.dueAt)}. Goods remain the property of {f.name}. Not a sale.</p>
        <div className="mt-16 flex justify-between text-xs text-muted"><span>Received by</span><span>For {f.name}</span></div>
      </article>
    </>
  );
}

import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { db } from "@/lib/db";
import { fmtDate, fmtMoney } from "@/lib/format";
import { amountInWords, GST_STATES } from "@/lib/gst";
import { openModule } from "@/lib/gate";
import { ActionForm, PrintButton } from "@/components/action-form";
import { Area, Field } from "@/components/fields";
import { Crumbs, Notice, Panel } from "@/components/ui";
import { cancelInvoice, mockIrn, savePortalIrn } from "../../factory-actions";

export const metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await openModule("invoicing", true);
  const { id } = await params;
  const i = await db.invoice.findFirst({ where: { id, factoryId: user.factoryId }, include: { payments: true } });
  if (!i) notFound();
  const f = user.factory;
  const real = i.irnMode === "portal";
  // Only the government's signed QR belongs on an invoice; a test IRN never gets one.
  const qr = real && i.signedQr ? await QRCode.toDataURL(i.signedQr, { margin: 1, width: 300 }) : null;
  const paid = i.payments.reduce((a, p) => a + p.amountMinor, 0);
  const tax: [string, number][] = i.igstMinor ? [[`IGST ${i.gstPct}%`, i.igstMinor]] : [[`CGST ${i.gstPct / 2}%`, i.cgstMinor], [`SGST ${i.gstPct / 2}%`, i.sgstMinor]];

  return (
    <>
      <div className="print:hidden">
        <Crumbs items={[{ href: "/app/money", label: "Money and GST" }, { label: i.number }]} />
        {i.status === "cancelled" && <Notice tone="danger" title="This invoice is cancelled" />}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px] print:block">
        <article className="panel p-6 text-sm sm:p-8 print:border-0 print:p-0">
          <header className="flex justify-between gap-6 border-b border-line pb-5">
            <div>
              <h1 className="text-xl font-semibold">{f.name}</h1>
              <p className="mt-1 text-muted">{[f.address, f.city, f.pincode].filter(Boolean).join(", ")}</p>
              <p className="num mt-1">GSTIN {f.gstin}</p>
            </div>
            <div className="text-right">
              <p className="text-base font-semibold">{i.status === "cancelled" ? "CANCELLED INVOICE" : "Tax invoice"}</p>
              <p className="num mt-1">{i.number}</p>
              <p className="num text-muted">{fmtDate(i.invoiceDate)}</p>
            </div>
          </header>
          <div className="grid grid-cols-2 gap-6 py-5">
            <div>
              <p className="text-xs text-muted">Billed to</p>
              <p className="font-medium">{i.buyerName}</p>
              <p className="text-muted">{i.buyerAddress}</p>
              <p className="num">{i.buyerGstin ? `GSTIN ${i.buyerGstin}` : "Unregistered"}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted">Place of supply</p>
              <p>{i.placeOfSupply} {GST_STATES[i.placeOfSupply]}</p>
              <p className="mt-2 text-xs text-muted">Reverse charge: No</p>
              <p className="mt-2 text-xs text-muted">Pay by {fmtDate(i.dueDate)}</p>
              {i.ewayBill && <p className="num mt-2 text-xs">E-way bill {i.ewayBill}</p>}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-y border-line">
              <thead><tr>{["Description", "HSN", "Pieces", "Rate", "Value"].map((h, n) => <th key={h} className={`th ${n > 1 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
              <tbody><tr><td className="td">{i.description}</td><td className="td num">{i.hsn}</td><td className="td num text-right">{i.qty.toLocaleString("en-IN")}</td><td className="td num text-right">{fmtMoney(i.rateMinor)}</td><td className="td num text-right">{fmtMoney(i.taxableMinor)}</td></tr></tbody>
            </table>
          </div>
          <dl className="ml-auto mt-4 w-64 max-w-full space-y-1.5">
            {tax.map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted">{k}</dt><dd className="num">{fmtMoney(v)}</dd></div>)}
            <div className="flex justify-between border-t border-line pt-2 text-base font-semibold"><dt>Total</dt><dd className="num">{fmtMoney(i.totalMinor)}</dd></div>
          </dl>
          <p className="mt-4">{amountInWords(i.totalMinor)}</p>
          {f.bankDetails && <p className="mt-4 whitespace-pre-line text-muted">Bank: {f.bankDetails}</p>}
          <footer className="mt-8 flex items-end justify-between gap-6">
            <div className="min-w-0">
              {qr && <img src={qr} alt="Signed e-invoice QR code" width={130} height={130} />}
              {i.irn && <p className="num mt-2 break-all text-xs">{real ? "IRN" : "TEST IRN, NOT VALID FOR GST"}: {i.irn}</p>}
              {real && i.ackNo && <p className="num text-xs">Ack no. {i.ackNo}</p>}
            </div>
            <p className="shrink-0 pt-12 text-right">For {f.name}<span className="block pt-10 text-xs text-muted">Authorised signatory</span></p>
          </footer>
        </article>
        <div className="space-y-6 print:hidden">
          <Panel title="Invoice">
            <div className="space-y-3 p-5">
              <PrintButton />
              <p className="text-sm text-muted">{fmtMoney(paid)} received, {fmtMoney(i.totalMinor - paid)} due.</p>
              {i.status === "issued" && <ActionForm action={cancelInvoice.bind(null, i.id)} submit="Cancel invoice" confirm={`Cancel ${i.number}? This cannot be undone.`} className="" buttonClass="btn-danger" />}
            </div>
          </Panel>
          {i.status === "issued" && (
            <Panel title="E-invoice">
              <div className="space-y-3 border-b border-line p-5 text-sm">
                <p className="text-muted">Download the file, upload it on the government e-invoice portal, then paste back the IRN and signed QR text.</p>
                <a className="btn-ghost" href={`/api/export/einvoice?id=${i.id}`}>Download e-invoice JSON</a>
                {!real && <ActionForm action={mockIrn.bind(null, i.id)} submit="Add a test IRN" className="" buttonClass="btn-sm" />}
              </div>
              <ActionForm action={savePortalIrn.bind(null, i.id)} submit="Save" keep>
                <Field label="IRN from the portal" name="irn" defaultValue={real ? (i.irn ?? "") : ""} maxLength={64} wide />
                <Field label="Ack number" name="ackNo" defaultValue={i.ackNo ?? ""} />
                <Field label="E-way bill number" name="ewayBill" defaultValue={i.ewayBill ?? ""} maxLength={12} />
                <Area label="Signed QR text" name="signedQr" defaultValue={i.signedQr ?? ""} />
              </ActionForm>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

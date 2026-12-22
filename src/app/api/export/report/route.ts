import { NextRequest, NextResponse } from "next/server";
import { canApprove, getUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { db, logEvent } from "@/lib/db";
import { hasFeature, type Feature } from "@/lib/features";
import { GST_STATES, indiaDay } from "@/lib/gst";
import { gstSummary } from "@/lib/insights";
import { payroll } from "@/lib/people";
import { onHand } from "@/lib/stock";

export const dynamic = "force-dynamic";

const rs = (minor: number) => minor / 100;
type Report = { feature: Feature; run: (f: string, month: string) => Promise<[string[], unknown[][]]> };

const REPORTS: Record<string, Report> = {
  stock: { feature: "materials", run: async (f) => {
    const [items, have] = await Promise.all([db.item.findMany({ where: { factoryId: f }, orderBy: { sku: "asc" } }), onHand(f)]);
    return [["Code", "Name", "Kind", "In stock", "Unit", "Reorder below", "Rate"], items.map((i) => [i.sku, i.name, i.kind, have.get(i.id) ?? 0, i.unit, i.reorderLevel, i.rateMinor == null ? "" : rs(i.rateMinor)])];
  } },
  gstr1: { feature: "invoicing", run: async (f, m) => {
    const g = await gstSummary(f, m);
    return [["GSTIN of buyer", "Buyer", "Invoice number", "Invoice date", "Invoice value", "Place of supply", "Reverse charge", "Type", "Rate", "Taxable value", "IGST", "CGST", "SGST", "IRN"], g.invoices.map((i) => [i.buyerGstin, i.buyerName, i.number, i.invoiceDate, rs(i.totalMinor), `${i.placeOfSupply}-${GST_STATES[i.placeOfSupply]}`, "N", i.buyerGstin ? "B2B" : "B2C", i.gstPct, rs(i.taxableMinor), rs(i.igstMinor), rs(i.cgstMinor), rs(i.sgstMinor), i.irnMode === "portal" ? i.irn : ""])];
  } },
  hsn: { feature: "invoicing", run: async (f, m) => {
    const by = new Map<string, { hsn: string; pct: number; qty: number; t: number; i: number; c: number; s: number }>();
    for (const x of (await gstSummary(f, m)).invoices) {
      const r = by.get(`${x.hsn}|${x.gstPct}`) ?? { hsn: x.hsn, pct: x.gstPct, qty: 0, t: 0, i: 0, c: 0, s: 0 };
      by.set(`${x.hsn}|${x.gstPct}`, { ...r, qty: r.qty + x.qty, t: r.t + x.taxableMinor, i: r.i + x.igstMinor, c: r.c + x.cgstMinor, s: r.s + x.sgstMinor });
    }
    return [["HSN", "Unit", "Quantity", "Rate", "Taxable value", "IGST", "CGST", "SGST"], [...by.values()].map((r) => [r.hsn, "PCS", r.qty, r.pct, rs(r.t), rs(r.i), rs(r.c), rs(r.s)])];
  } },
  purchases: { feature: "invoicing", run: async (f, m) => {
    const start = new Date(`${m}-01T00:00:00Z`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const rows = await db.supplierBill.findMany({ where: { factoryId: f, status: "open", billDate: { gte: start, lt: end } }, include: { po: true }, orderBy: { billDate: "asc" } });
    return [["Supplier", "GSTIN", "Bill", "Date", "PO", "Taxable value", "GST", "Total", "Flag"], rows.map((b) => [b.supplier, b.supplierGstin, b.number, b.billDate, b.po?.number, rs(b.taxableMinor), rs(b.gstMinor), rs(b.taxableMinor + b.gstMinor), b.flag])];
  } },
  itc04: { feature: "jobwork", run: async (f) => {
    const rows = await db.jobWork.findMany({ where: { factoryId: f }, orderBy: { sentAt: "asc" } });
    return [["GSTIN of job worker", "Job worker", "Challan number", "Challan date", "Goods", "HSN", "Unit", "Quantity sent", "Taxable value", "Nature of job work", "Quantity back", "Loss", "Still out"], rows.map((j) => [j.vendorGstin, j.vendor, j.number, j.sentAt, j.description, j.hsn, "PCS", j.qtySent, rs(j.valueMinor), j.process, j.qtyBack, j.qtyLoss, j.qtySent - j.qtyBack - j.qtyLoss])];
  } },
  payroll: { feature: "people", run: async (f, m) => [["Name", "Paid by", "Days", "Pieces", "Overtime hours", "Earned", "Overtime", "Bonus", "Gross", "Advance", "Deduction", "Net", "Paid", "Still to pay"], (await payroll(f, m)).map(({ worker: w, pay: p }) => [w.name, w.wageType, p.days, p.pieces, p.overtimeHours, rs(p.base), rs(p.overtime), rs(p.bonus), rs(p.gross), rs(p.advance), rs(p.deduction), rs(p.net), rs(p.paid), rs(p.due)])] },
};

/** CSV reports for the signed-in factory. Owners and managers only: they hold pay, prices and tax figures. */
export async function GET(req: NextRequest) {
  const user = await getUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  if (!canApprove(user)) return new NextResponse("Only owners and managers can download reports.", { status: 403 });
  const name = req.nextUrl.searchParams.get("name") ?? "";
  const report = Object.hasOwn(REPORTS, name) ? REPORTS[name] : null;
  if (!report || !hasFeature(user.factory, report.feature)) return new NextResponse("Unknown report", { status: 404 });
  const asked = req.nextUrl.searchParams.get("month") ?? "";
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : indiaDay().slice(0, 7);
  const [head, rows] = await report.run(user.factoryId, month);
  await logEvent(user.factoryId, { id: user.id, name: user.name }, "export.report", `${name} ${month}, ${rows.length} rows`);
  // The byte-order mark makes Excel read ₹ and Hindi names correctly.
  return new NextResponse(`\uFEFF${toCsv(head, rows)}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}-${month}.csv"`, "Cache-Control": "no-store" } });
}

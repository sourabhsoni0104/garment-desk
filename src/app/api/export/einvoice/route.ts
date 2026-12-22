import { NextRequest, NextResponse } from "next/server";
import { canApprove, getUser } from "@/lib/auth";
import { db, logEvent } from "@/lib/db";
import { hasFeature } from "@/lib/features";
import { stateOf, validGstin } from "@/lib/gst";

export const dynamic = "force-dynamic";
const rs = (minor: number) => Math.round(minor) / 100;
const dmy = (d: Date) => d.toISOString().slice(0, 10).split("-").reverse().join("/");

/** One invoice in the government e-invoice layout (schema 1.1), for upload on the portal. */
export async function GET(req: NextRequest) {
  const user = await getUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  if (!canApprove(user) || !hasFeature(user.factory, "invoicing")) return new NextResponse("Not allowed", { status: 403 });
  const i = await db.invoice.findFirst({ where: { id: (req.nextUrl.searchParams.get("id") ?? "").slice(0, 40), factoryId: user.factoryId, status: "issued" }, include: { saleOrder: { include: { buyer: true } } } });
  if (!i) return new NextResponse("Invoice not found", { status: 404 });
  const f = user.factory;
  const b = i.saleOrder?.buyer;
  const missing = [
    !validGstin(f.gstin) && "your GSTIN (Settings)", !f.address && "your address (Settings)", !f.city && "your city (Settings)", !/^\d{6}$/.test(f.pincode ?? "") && "your PIN code (Settings)",
    !validGstin(i.buyerGstin) && "the buyer's GSTIN (e-invoices are only for registered buyers)", !b?.address && "the buyer's address (Buyers)", !/^\d{6}$/.test(b?.pincode ?? "") && "the buyer's PIN code (Buyers)",
  ].filter(Boolean);
  if (missing.length) return new NextResponse(`The e-invoice file still needs: ${missing.join("; ")}.`, { status: 422 });
  const doc = {
    Version: "1.1",
    TranDtls: { TaxSch: "GST", SupTyp: "B2B", RegRev: "N", IgstOnIntra: "N" },
    DocDtls: { Typ: "INV", No: i.number, Dt: dmy(i.invoiceDate) },
    SellerDtls: { Gstin: f.gstin, LglNm: f.name, Addr1: f.address!.slice(0, 100), Loc: f.city, Pin: Number(f.pincode), Stcd: stateOf(f.gstin) },
    BuyerDtls: { Gstin: i.buyerGstin, LglNm: i.buyerName, Pos: i.placeOfSupply, Addr1: b!.address!.slice(0, 100), Loc: b!.address!.split(",").pop()!.trim().slice(0, 50).padEnd(3, "."), Pin: Number(b!.pincode), Stcd: stateOf(i.buyerGstin) },
    ItemList: [{ SlNo: "1", PrdDesc: i.description, IsServc: "N", HsnCd: i.hsn, Qty: i.qty, Unit: "PCS", UnitPrice: rs(i.rateMinor), TotAmt: rs(i.taxableMinor), Discount: 0, AssAmt: rs(i.taxableMinor), GstRt: i.gstPct, IgstAmt: rs(i.igstMinor), CgstAmt: rs(i.cgstMinor), SgstAmt: rs(i.sgstMinor), TotItemVal: rs(i.totalMinor) }],
    ValDtls: { AssVal: rs(i.taxableMinor), CgstVal: rs(i.cgstMinor), SgstVal: rs(i.sgstMinor), IgstVal: rs(i.igstMinor), TotInvVal: rs(i.totalMinor) },
  };
  await logEvent(user.factoryId, { id: user.id, name: user.name }, "export.einvoice", i.number);
  return new NextResponse(JSON.stringify([doc], null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${i.number.replace(/\//g, "-")}.json"`, "Cache-Control": "no-store" } });
}

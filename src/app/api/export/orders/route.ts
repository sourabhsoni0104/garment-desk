import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { cell } from "@/lib/csv";
import { db, logEvent } from "@/lib/db";
import { fromMinor, parseSizes } from "@/lib/format";

export const dynamic = "force-dynamic";

/** CSV export of sale orders for the signed-in factory (max 10,000 rows). */
export async function GET() {
  const user = await getUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  const orders = await db.saleOrder.findMany({ where: { factoryId: user.factoryId }, orderBy: { createdAt: "desc" }, take: 10_000 });
  const head = ["Number", "Buyer", "Style", "Garment", "Fabric", "Color", "Qty", "Sizes", "Ship date", "Unit price", "Currency", "Status", "Source", "Created"];
  const rows = orders.map((o) =>
    [
      o.number, o.buyerName, o.styleName, o.garmentType, o.fabric, o.color, o.quantity,
      parseSizes(o.sizes).map((s) => `${s.size}:${s.qty}`).join(" "),
      o.shipDate, fromMinor(o.unitPriceMinor), o.currency, o.status, o.source, o.createdAt,
    ].map(cell).join(","),
  );
  await logEvent(user.factoryId, { id: user.id, name: user.name }, "export.orders_csv", `${orders.length} rows`);
  return new NextResponse([head.join(","), ...rows].join("\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="sale-orders.csv"`, "Cache-Control": "no-store" },
  });
}

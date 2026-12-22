import { NextRequest, NextResponse } from "next/server";
import { checkPassword, getUser } from "@/lib/auth";
import { db, logEvent } from "@/lib/db";
import { rateLimit, sameOrigin } from "@/lib/security";

export const dynamic = "force-dynamic";

/** A plain link can't start the export: it needs the owner's password, sent from the Settings form. */
export async function GET() {
  return new NextResponse("Open Settings → Your data and confirm your password to download.", { status: 405, headers: { Allow: "POST" } });
}

/**
 * Owner-only, machine-readable export of everything in the workspace (data portability).
 * Step-up check: the owner's password is asked again, because this file contains everything.
 */
export async function POST(req: NextRequest) {
  // Route handlers don't get the framework's built-in cross-site check, so do it here.
  if (!sameOrigin(req)) return new NextResponse("Cross-site request refused.", { status: 403 });
  const user = await getUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  if (user.role !== "owner") return new NextResponse("Only the workspace owner can export all data.", { status: 403 });
  const limit = await rateLimit(`export:${user.factoryId}`, 5, 3600);
  if (!limit.ok) return new NextResponse("Too many exports. Try again later.", { status: 429, headers: { "Retry-After": String(limit.retryAfter) } });

  const form = await req.formData().catch(() => null);
  if (!(await checkPassword(String(form?.get("password") ?? ""), user.passwordHash))) {
    await logEvent(user.factoryId, { id: user.id, name: user.name }, "export.workspace_json", "wrong password", "fail");
    return new NextResponse("Password is incorrect. Go back and try again.", { status: 403 });
  }

  const f = user.factoryId;
  const [factory, users, buyers, mills, saleOrders, purchaseOrders, lots, messages, events] = await Promise.all([
    db.factory.findUnique({ where: { id: f } }),
    // Never export password hashes, two-step secrets, recovery codes or session tokens.
    db.user.findMany({ where: { factoryId: f }, select: { id: true, name: true, email: true, role: true, phone: true, createdAt: true } }),
    db.buyer.findMany({ where: { factoryId: f } }),
    // The mills' private page links work like passwords, so they stay out.
    db.mill.findMany({ where: { factoryId: f }, omit: { portalToken: true } }),
    db.saleOrder.findMany({ where: { factoryId: f } }),
    db.purchaseOrder.findMany({ where: { factoryId: f } }),
    db.lot.findMany({ where: { factoryId: f }, include: { logs: true } }),
    db.message.findMany({ where: { factoryId: f } }),
    db.event.findMany({ where: { factoryId: f }, orderBy: { createdAt: "desc" }, take: 20_000 }),
  ]);
  const where = { where: { factoryId: f } };
  const [stores, items, styles, stockMoves, receipts, bills, invoices, payments, expenses, workers, attendance, wageEntries, tasks, workCenters, jobCards, downtime, qcChecks, jobWork, shipments, milestones, samples, proposals] = await Promise.all([
    db.store.findMany(where), db.item.findMany(where), db.style.findMany({ ...where, include: { bom: true } }), db.stockMove.findMany(where), db.goodsReceipt.findMany(where), db.supplierBill.findMany(where),
    db.invoice.findMany(where), db.payment.findMany(where), db.expense.findMany(where), db.worker.findMany(where), db.attendance.findMany(where), db.wageEntry.findMany(where), db.task.findMany(where),
    db.workCenter.findMany(where), db.jobCard.findMany(where), db.downtime.findMany(where), db.qcCheck.findMany(where), db.jobWork.findMany(where), db.shipment.findMany(where), db.milestone.findMany(where), db.sample.findMany(where), db.proposal.findMany(where),
  ]);
  await logEvent(f, { id: user.id, name: user.name }, "export.workspace_json");
  const body = JSON.stringify(
    { exportedAt: new Date().toISOString(), note: "Money fields ending in Minor are in paise (1/100 of the currency unit).", factory, users, buyers, mills, saleOrders, purchaseOrders, lots, messages, events,
      stores, items, styles, stockMoves, receipts, bills, invoices, payments, expenses, workers, attendance, wageEntries, tasks, workCenters, jobCards, downtime, qcChecks, jobWork, shipments, milestones, samples, proposals },
    null,
    2,
  );
  return new NextResponse(body, {
    headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="workspace-export.json"`, "Cache-Control": "no-store" },
  });
}

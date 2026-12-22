"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as z from "zod/v4";
import { actingUser, canApprove, checkPassword, endSession, getSession, hashPassword, revokeOtherSessions, type CurrentUser } from "@/lib/auth";
import { approvePurchaseOrder, approveSaleOrder, sendPurchaseOrder } from "@/lib/approvals";
import { sendEmail } from "@/lib/email";
import { db, logEvent, nextNumber } from "@/lib/db";
import { fromMinor, sizesFromText, toMinor } from "@/lib/format";
import { validGstin } from "@/lib/gst";
import { handleInbound } from "@/lib/inbound";
import { readUpload } from "@/lib/upload";
import { optDate, optNum, optStr, str } from "@/lib/input";
import { draftMillPO, draftSaleOrder, engineNote, type MillInfo } from "@/lib/loom";
import { applyProduction, shipLot, STAGES, type Stage } from "@/lib/production";
import { isBreachedPassword, passwordProblem, rateLimit } from "@/lib/security";
import { normalisePhone } from "@/lib/whatsapp";

// ------------------------------------------------------------------ input helpers
// Every field is read through src/lib/input.ts: trimmed, length-capped, numbers non-negative and bounded.

const isoOrNull = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(s).getTime()) ? new Date(s) : null);
const actor = (u: CurrentUser) => ({ id: u.id, name: u.name });
const millInfo = (m: { name: string; fabrics: string | null; defaultRateMinor: number | null }): MillInfo => ({
  name: m.name,
  fabrics: m.fabrics,
  defaultRate: fromMinor(m.defaultRateMinor),
});

// ------------------------------------------------------------------ Sale orders

/** Order desk: buyer text and/or PO photo/PDF -> AI draft sale order. */
export async function createOrderFromInput(form: FormData) {
  const user = await actingUser();
  const text = str(form, "text", 20000);
  const upload = await readUpload(form);
  const attachment = upload?.attachment;
  if (!text && !attachment) throw new Error("Paste the buyer message or attach a PO.");

  const buyers = await db.buyer.findMany({ where: { factoryId: user.factoryId }, select: { id: true, name: true } });
  const draft = await draftSaleOrder(user.factoryId, text, attachment, buyers.map((b) => b.name));
  const data = draft.data;
  const chosenBuyer = str(form, "buyerId", 40);
  const matched =
    buyers.find((b) => b.id === chosenBuyer) ??
    (data.buyerName ? buyers.find((b) => b.name.toLowerCase() === data.buyerName!.toLowerCase()) : undefined);

  const so = await db.saleOrder.create({
    data: {
      factoryId: user.factoryId,
      number: await nextNumber(user.factoryId, "so"),
      buyerId: matched?.id ?? null,
      buyerName: (matched?.name ?? data.buyerName)?.slice(0, 120) ?? null,
      styleName: data.styleName.slice(0, 120) || "Untitled style",
      garmentType: data.garmentType,
      fabric: data.fabric,
      color: data.color,
      quantity: Math.min(Math.max(0, Math.round(data.quantity || 0)), 10_000_000),
      sizes: JSON.stringify(data.sizes.filter((s) => s.qty > 0)),
      shipDate: isoOrNull(data.shipDate),
      unitPriceMinor: toMinor(data.unitPrice),
      currency: (data.currency || "INR").slice(0, 3).toUpperCase(),
      notes: data.notes,
      source: attachment ? "image" : "paste",
      rawInput: text || `(attachment: ${upload?.name})`,
      aiConfidence: Math.min(1, Math.max(0, data.confidence)),
      aiNotes: engineNote(draft),
    },
  });
  await logEvent(user.factoryId, actor(user), "so.drafted", so.number);
  redirect(`/app/orders/${so.id}`);
}

export async function createBlankOrder() {
  const user = await actingUser();
  const so = await db.saleOrder.create({
    data: { factoryId: user.factoryId, number: await nextNumber(user.factoryId, "so"), styleName: "New style", source: "manual" },
  });
  redirect(`/app/orders/${so.id}`);
}

async function ownOrder(factoryId: string, id: string) {
  const so = await db.saleOrder.findFirst({ where: { id: String(id).slice(0, 40), factoryId } });
  if (!so) throw new Error("Order not found");
  return so;
}

export async function updateOrder(id: string, form: FormData) {
  const user = await actingUser();
  const so = await ownOrder(user.factoryId, id);
  if (so.status !== "draft" && !canApprove(user)) throw new Error("Only owners/managers can edit approved orders.");
  if (so.status === "cancelled" || so.status === "dispatched") throw new Error("This order is closed.");
  const sizes = sizesFromText(str(form, "sizes", 500)).filter((s) => s.qty > 0 && s.qty <= 10_000_000).slice(0, 30);
  const buyerId = optStr(form, "buyerId", 40);
  const buyer = buyerId ? await db.buyer.findFirst({ where: { id: buyerId, factoryId: user.factoryId } }) : null;
  const styleId = optStr(form, "styleId", 40);
  const style = styleId ? await db.style.findFirst({ where: { id: styleId, factoryId: user.factoryId } }) : null;
  let quantity = Math.round(optNum(form, "quantity") ?? 0);
  if (!quantity && sizes.length) quantity = sizes.reduce((a, s) => a + s.qty, 0);
  await db.saleOrder.update({
    where: { id: so.id },
    data: {
      buyerId: buyer?.id ?? null,
      buyerName: buyer?.name ?? optStr(form, "buyerName", 120),
      styleName: str(form, "styleName", 120) || so.styleName,
      ...(form.has("styleId") ? { styleId: style?.id ?? null } : {}),
      garmentType: optStr(form, "garmentType", 60),
      fabric: optStr(form, "fabric", 80),
      color: optStr(form, "color", 60),
      quantity,
      sizes: JSON.stringify(sizes),
      shipDate: optDate(form, "shipDate"),
      unitPriceMinor: toMinor(optNum(form, "unitPrice", 10_000_000)),
      currency: (str(form, "currency", 3) || "INR").toUpperCase(),
      notes: optStr(form, "notes", 2000),
    },
  });
  revalidatePath(`/app/orders/${so.id}`);
}

export async function approveOrder(id: string) {
  const user = await actingUser("approver");
  const so = await ownOrder(user.factoryId, id);
  await approveSaleOrder(user.factoryId, so.id, actor(user));
  revalidatePath(`/app/orders/${so.id}`);
}

export async function setOrderStatus(id: string, status: string) {
  const user = await actingUser("approver");
  if (!["cancelled", "dispatched"].includes(status)) throw new Error("Invalid status");
  const so = await ownOrder(user.factoryId, id);
  await db.saleOrder.update({ where: { id: so.id }, data: { status } });
  await logEvent(user.factoryId, actor(user), `so.${status}`, so.number);
  revalidatePath(`/app/orders/${so.id}`);
}

export async function deleteDraftOrder(id: string) {
  const user = await actingUser("approver");
  const so = await ownOrder(user.factoryId, id);
  const { count } = await db.saleOrder.deleteMany({ where: { id: so.id, factoryId: user.factoryId, status: "draft" } });
  if (!count) throw new Error("Only drafts can be deleted. Cancel approved orders instead.");
  await logEvent(user.factoryId, actor(user), "so.deleted", so.number);
  redirect("/app/orders");
}

/** Loom drafts the mill PO for an order. */
export async function draftPOForOrder(id: string) {
  const user = await actingUser();
  const so = await ownOrder(user.factoryId, id);
  const mills = await db.mill.findMany({ where: { factoryId: user.factoryId } });
  const draft = await draftMillPO(user.factoryId, so, mills.map(millInfo), user.factory.wastagePct);
  const data = draft.data;
  const mill = data.millName ? mills.find((m) => m.name.toLowerCase() === data.millName!.toLowerCase()) : undefined;
  const po = await db.purchaseOrder.create({
    data: {
      factoryId: user.factoryId,
      number: await nextNumber(user.factoryId, "po"),
      saleOrderId: so.id,
      millId: mill?.id ?? null,
      millName: (mill?.name ?? data.millName)?.slice(0, 120) ?? null,
      fabric: data.fabric.slice(0, 80) || "Fabric",
      color: data.color,
      gsm: data.gsm != null && data.gsm > 0 && data.gsm < 2000 ? data.gsm : null,
      quantity: Math.min(Math.max(0, data.quantity), 10_000_000),
      unit: data.unit,
      rateMinor: toMinor(data.rate),
      needBy: isoOrNull(data.needBy),
      source: "loom",
      aiNotes: engineNote(draft, data.reasoning),
    },
  });
  await logEvent(user.factoryId, actor(user), "po.drafted", `${po.number} for ${so.number}`);
  redirect(`/app/purchase-orders/${po.id}`);
}

/** Split an approved order into a production lot. */
export async function createLot(orderId: string, form: FormData) {
  const user = await actingUser("approver");
  const so = await ownOrder(user.factoryId, orderId);
  if (!["approved", "in_production"].includes(so.status)) throw new Error("Approve the order before starting production.");
  const existing = await db.lot.aggregate({ where: { saleOrderId: so.id }, _sum: { targetQty: true } });
  const remaining = so.quantity - (existing._sum.targetQty ?? 0);
  const qty = Math.min(remaining, Math.round(optNum(form, "qty") ?? remaining));
  if (qty <= 0) throw new Error("Nothing left to plan for this order.");
  const lot = await db.lot.create({
    data: { factoryId: user.factoryId, saleOrderId: so.id, number: await nextNumber(user.factoryId, "lot"), targetQty: qty },
  });
  await db.saleOrder.update({ where: { id: so.id }, data: { status: "in_production" } });
  await logEvent(user.factoryId, actor(user), "lot.created", `${lot.number} (${so.number})`);
  revalidatePath(`/app/orders/${so.id}`);
  revalidatePath("/app/floor");
}

// ------------------------------------------------------------------ Purchase orders

async function ownPO(factoryId: string, id: string) {
  const po = await db.purchaseOrder.findFirst({ where: { id: String(id).slice(0, 40), factoryId } });
  if (!po) throw new Error("Purchase order not found");
  return po;
}

export async function createBlankPO() {
  const user = await actingUser();
  const po = await db.purchaseOrder.create({
    data: { factoryId: user.factoryId, number: await nextNumber(user.factoryId, "po"), fabric: "Fabric", source: "manual" },
  });
  redirect(`/app/purchase-orders/${po.id}`);
}

export async function updatePO(id: string, form: FormData) {
  const user = await actingUser();
  const po = await ownPO(user.factoryId, id);
  if (po.status !== "draft" && !canApprove(user)) throw new Error("Only owners/managers can edit approved POs.");
  const millId = optStr(form, "millId", 40);
  const mill = millId ? await db.mill.findFirst({ where: { id: millId, factoryId: user.factoryId } }) : null;
  const soId = optStr(form, "saleOrderId", 40);
  const so = soId ? await db.saleOrder.findFirst({ where: { id: soId, factoryId: user.factoryId } }) : null;
  const unit = str(form, "unit", 4);
  const gsm = optNum(form, "gsm", 2000);
  await db.purchaseOrder.update({
    where: { id: po.id },
    data: {
      millId: mill?.id ?? null,
      millName: mill?.name ?? optStr(form, "millName", 120),
      saleOrderId: so?.id ?? null,
      fabric: str(form, "fabric", 80) || po.fabric,
      color: optStr(form, "color", 60),
      gsm: gsm != null ? Math.round(gsm) : null,
      quantity: optNum(form, "quantity") ?? 0,
      unit: ["m", "kg", "pcs", "cone"].includes(unit) ? unit : "m",
      rateMinor: toMinor(optNum(form, "rate", 1_000_000)),
      needBy: optDate(form, "needBy"),
      notes: optStr(form, "notes", 2000),
    },
  });
  revalidatePath(`/app/purchase-orders/${po.id}`);
}

export async function approvePO(id: string) {
  const user = await actingUser("approver");
  const po = await ownPO(user.factoryId, id);
  await approvePurchaseOrder(user.factoryId, po.id, actor(user));
  revalidatePath(`/app/purchase-orders/${po.id}`);
}

/** Send an approved PO to the mill on WhatsApp (or mark as sent if WhatsApp is not connected). */
export async function sendPO(id: string) {
  const user = await actingUser("approver");
  const po = await ownPO(user.factoryId, id);
  await sendPurchaseOrder(user.factoryId, po.id, actor(user));
  revalidatePath(`/app/purchase-orders/${po.id}`);
}

export async function setPOStatus(id: string, status: string) {
  const user = await actingUser("approver");
  if (!["received", "cancelled"].includes(status)) throw new Error("Invalid status");
  const po = await ownPO(user.factoryId, id);
  await db.purchaseOrder.update({ where: { id: po.id }, data: { status } });
  await logEvent(user.factoryId, actor(user), `po.${status}`, po.number);
  revalidatePath(`/app/purchase-orders/${po.id}`);
}

export async function deleteDraftPO(id: string) {
  const user = await actingUser("approver");
  const po = await ownPO(user.factoryId, id);
  const { count } = await db.purchaseOrder.deleteMany({ where: { id: po.id, factoryId: user.factoryId, status: "draft" } });
  if (!count) throw new Error("Only drafts can be deleted.");
  await logEvent(user.factoryId, actor(user), "po.deleted", po.number);
  redirect("/app/purchase-orders");
}

// ------------------------------------------------------------------ Shop floor

export async function recordProduction(lotId: string, form: FormData) {
  const user = await actingUser();
  const stage = str(form, "stage", 20) as Stage;
  if (!STAGES.includes(stage)) throw new Error("Pick a stage");
  const qty = Math.round(optNum(form, "qty", 100_000) ?? 0);
  if (qty <= 0) throw new Error("Enter pieces completed");
  const r = await applyProduction({ factoryId: user.factoryId, lotId: String(lotId).slice(0, 40), stage, qty, byName: user.name, source: "app" });
  if (!r.ok) throw new Error(r.error);
  revalidatePath("/app/floor");
}

export async function dispatchLot(lotId: string) {
  const user = await actingUser("approver");
  const r = await shipLot(user.factoryId, String(lotId).slice(0, 40), user.name);
  if (!r.ok) throw new Error(r.error);
  await logEvent(user.factoryId, actor(user), "lot.dispatched", `${r.lot.number} on ${r.shipment.number}`);
  revalidatePath("/app/floor");
}

// ------------------------------------------------------------------ Masters

/** Optional GSTIN. A wrong character here would make every invoice to this party wrong, so it is checked. */
function gstinField(form: FormData) {
  const g = str(form, "gstin", 15).toUpperCase();
  if (g && !validGstin(g)) throw new Error("That GSTIN is not valid. Check it against the registration certificate.");
  return g || null;
}

export async function saveBuyer(form: FormData) {
  const user = await actingUser();
  const name = str(form, "name", 120);
  if (!name) throw new Error("Name is required");
  const data = { name, phone: normalisePhone(str(form, "phone", 20)), email: optStr(form, "email", 254), gstin: gstinField(form), notes: optStr(form, "notes", 2000), address: optStr(form, "address", 300), pincode: optStr(form, "pincode", 6), creditDays: Math.round(optNum(form, "creditDays", 365) ?? 30) };
  const id = optStr(form, "id", 40);
  if (id) await db.buyer.updateMany({ where: { id, factoryId: user.factoryId }, data });
  else await db.buyer.create({ data: { ...data, factoryId: user.factoryId } });
  revalidatePath("/app/buyers");
}

export async function deleteBuyer(id: string) {
  const user = await actingUser("approver");
  const { count } = await db.buyer.deleteMany({ where: { id: String(id).slice(0, 40), factoryId: user.factoryId } });
  if (count) await logEvent(user.factoryId, actor(user), "buyer.deleted", id);
  revalidatePath("/app/buyers");
}

export async function saveMill(form: FormData) {
  const user = await actingUser();
  const name = str(form, "name", 120);
  if (!name) throw new Error("Name is required");
  const data = {
    name,
    phone: normalisePhone(str(form, "phone", 20)),
    email: optStr(form, "email", 254),
    fabrics: optStr(form, "fabrics", 300),
    defaultRateMinor: toMinor(optNum(form, "defaultRate", 1_000_000)),
    gstin: gstinField(form),
    leadTimeDays: Math.round(optNum(form, "leadTimeDays", 365) ?? 14),
  };
  const id = optStr(form, "id", 40);
  if (id) await db.mill.updateMany({ where: { id, factoryId: user.factoryId }, data });
  else await db.mill.create({ data: { ...data, factoryId: user.factoryId } });
  revalidatePath("/app/mills");
}

export async function deleteMill(id: string) {
  const user = await actingUser("approver");
  const { count } = await db.mill.deleteMany({ where: { id: String(id).slice(0, 40), factoryId: user.factoryId } });
  if (count) await logEvent(user.factoryId, actor(user), "mill.deleted", id);
  revalidatePath("/app/mills");
}

// ------------------------------------------------------------------ Settings & team

export async function saveFactory(form: FormData) {
  const user = await actingUser("approver");
  const wa = optStr(form, "waPhoneNumberId", 30);
  if (wa && !/^\d{5,30}$/.test(wa)) throw new Error("The phone number ID is digits only.");
  if (wa) {
    const clash = await db.factory.findFirst({ where: { waPhoneNumberId: wa, NOT: { id: user.factoryId } } });
    if (clash) throw new Error("That WhatsApp number is connected to another workspace.");
  }
  await db.factory.update({
    where: { id: user.factoryId },
    data: {
      name: str(form, "name", 120) || user.factory.name,
      city: optStr(form, "city", 80),
      gstin: gstinField(form),
      address: optStr(form, "address", 300),
      pincode: optStr(form, "pincode", 6),
      bankDetails: optStr(form, "bankDetails", 300),
      waPhoneNumberId: wa,
      wastagePct: optNum(form, "wastagePct", 50) ?? 5,
    },
  });
  await logEvent(user.factoryId, actor(user), "factory.updated", wa ? "WhatsApp number linked" : undefined);
  revalidatePath("/app/settings");
}

const MemberSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.email().max(254),
  role: z.enum(["manager", "supervisor"]), // never "owner": role is allow-listed
});

async function checkNewPassword(pw: string) {
  const problem = passwordProblem(pw);
  if (problem) throw new Error(problem);
  if (await isBreachedPassword(pw)) throw new Error("That password appears in a known data breach. Choose another.");
}

export async function addMember(form: FormData) {
  const user = await actingUser("owner");
  const d = MemberSchema.parse({ name: str(form, "name", 80), email: str(form, "email", 254).toLowerCase(), role: str(form, "role", 20) });
  const password = String(form.get("password") ?? "");
  await checkNewPassword(password);
  if (await db.user.findUnique({ where: { email: d.email } })) throw new Error("That email cannot be added. Use a different address.");
  await db.user.create({
    data: { factoryId: user.factoryId, name: d.name, email: d.email, role: d.role, phone: normalisePhone(str(form, "phone", 20)), passwordHash: await hashPassword(password) },
  });
  await logEvent(user.factoryId, actor(user), "team.added", `${d.name} (${d.role})`);
  revalidatePath("/app/settings");
}

export async function removeMember(id: string) {
  const user = await actingUser("owner");
  if (id === user.id) throw new Error("You cannot remove yourself.");
  // Deleting the user cascades to their sessions, so they are signed out everywhere immediately.
  const { count } = await db.user.deleteMany({ where: { id: String(id).slice(0, 40), factoryId: user.factoryId, NOT: { role: "owner" } } });
  if (count) await logEvent(user.factoryId, actor(user), "team.removed", id);
  revalidatePath("/app/settings");
}

/** Owner sets a new temporary password for a member (account recovery without email) and signs them out everywhere. */
export async function resetMemberPassword(id: string, form: FormData) {
  const user = await actingUser("owner");
  const member = await db.user.findFirst({ where: { id: String(id).slice(0, 40), factoryId: user.factoryId, NOT: { role: "owner" } } });
  if (!member) throw new Error("Member not found");
  const password = String(form.get("password") ?? "");
  await checkNewPassword(password);
  await db.user.update({ where: { id: member.id }, data: { passwordHash: await hashPassword(password), passwordChangedAt: new Date() } });
  await revokeOtherSessions(member.id);
  await logEvent(user.factoryId, actor(user), "team.password_reset", member.name);
  revalidatePath("/app/settings");
}

export async function updateProfile(form: FormData) {
  const user = await actingUser();
  const name = str(form, "name", 80);
  if (name.length < 2) throw new Error("Enter your name");
  await db.user.update({ where: { id: user.id }, data: { name, phone: normalisePhone(str(form, "phone", 20)) } });
  await logEvent(user.factoryId, actor(user), "profile.updated");
  revalidatePath("/app/settings");
}

/** Change password: re-authenticate with the current one, then revoke every other session. */
export async function changePassword(form: FormData) {
  const session = await getSession();
  if (!session) redirect("/login");
  const user = session.user;
  const limit = await rateLimit(`pwchange:${user.id}`, 5, 15 * 60);
  if (!limit.ok) throw new Error("Too many attempts. Try again later.");
  if (!(await checkPassword(String(form.get("current") ?? ""), user.passwordHash))) {
    await logEvent(user.factoryId, actor(user), "auth.password_change", "wrong current password", "fail");
    throw new Error("Current password is incorrect.");
  }
  const next = String(form.get("next") ?? "");
  await checkNewPassword(next);
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next), passwordChangedAt: new Date() } });
  await revokeOtherSessions(user.id, session.sessionId);
  await logEvent(user.factoryId, actor(user), "auth.password_change", "other sessions revoked");
  await sendEmail({
    to: user.email,
    subject: "Your password was changed",
    lines: [`Hello ${user.name},`, "The password for your account was just changed and your other devices were signed out.", "If this was not you, contact the workspace owner straight away."],
  });
  revalidatePath("/app/settings");
}

export async function revokeSession(id: string) {
  const user = await actingUser();
  await db.session.updateMany({ where: { id: String(id).slice(0, 40), userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await logEvent(user.factoryId, actor(user), "auth.session_revoked");
  revalidatePath("/app/settings");
}

/** Owner permanently deletes the workspace and all its data (re-authentication + typed confirmation). */
export async function deleteWorkspace(form: FormData) {
  const user = await actingUser("owner");
  if (!(await checkPassword(String(form.get("password") ?? ""), user.passwordHash))) throw new Error("Password is incorrect.");
  if (str(form, "confirm", 120) !== user.factory.name) throw new Error("Type the factory name exactly to confirm.");
  // Cascades to users, sessions, orders, POs, lots, messages and audit events.
  await db.factory.delete({ where: { id: user.factoryId } });
  await db.securityLog.create({ data: { action: "workspace.deleted", detail: `factory ${user.factoryId}` } });
  await endSession();
  redirect("/login");
}

/** A non-owner leaves the workspace and deletes their own account. */
export async function deleteMyAccount(form: FormData) {
  const user = await actingUser();
  if (user.role === "owner") throw new Error("Owners delete the whole workspace instead.");
  if (!(await checkPassword(String(form.get("password") ?? ""), user.passwordHash))) throw new Error("Password is incorrect.");
  await logEvent(user.factoryId, actor(user), "account.deleted", user.name);
  await db.user.delete({ where: { id: user.id } });
  await endSession();
  redirect("/login");
}

// ------------------------------------------------------------------ WhatsApp simulator

export async function simulateInbound(form: FormData) {
  const user = await actingUser("approver");
  const body = str(form, "body", 4000);
  const phone = normalisePhone(str(form, "phone", 20));
  if (!body || !phone) throw new Error("Enter a phone number and a message.");
  await handleInbound({ factoryId: user.factoryId, phone, senderName: optStr(form, "name", 80), body, channel: "simulator" });
  revalidatePath("/app/inbox");
  // Land on the conversation so the result is visible straight away.
  redirect(`/app/inbox?c=${phone}`);
}

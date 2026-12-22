"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { approvePurchaseOrder, approveSaleOrder, notify, sendPurchaseOrder } from "@/lib/approvals";
import { decideProposal, runAgents } from "@/lib/agents";
import { actingUser, type CurrentUser } from "@/lib/auth";
import { db, logEvent, nextNumber } from "@/lib/db";
import { FEATURES, hasFeature, type Feature } from "@/lib/features";
import { fmtMoney, toMinor } from "@/lib/format";
import { financialYear, GST_RATES, GST_STATES, indiaDay, splitGst, stateOf, validGstin } from "@/lib/gst";
import { type ActionResult, need, needNum, oneOf, optDate, optNum, optStr, result, str, UserError } from "@/lib/input";
import { answer, type Answer } from "@/lib/insights";
import { aiEnabled, canRead, draftBuyNote, engineNote, scanSupplierBill, transcribe } from "@/lib/loom";
import { SAY, langOf } from "@/lib/people";
import { addDays, aqlPlan, balance, matchItem } from "@/lib/planning";
import { shipLot, STAGES } from "@/lib/production";
import { randomToken } from "@/lib/security";
import { batches, draftShortages, ensureItem, ensureStyle, exclusive, fabricSku, getStore, MAIN_STORE, nextDoc, round3, takeOut } from "@/lib/stock";
import { readUpload } from "@/lib/upload";
import { normalisePhone } from "@/lib/whatsapp";

type Role = "any" | "approver" | "owner";
type Who = { user: CurrentUser; f: string; actor: { id: string; name: string } };

/** Every action goes through here: sign-in, role, rate limit and module switch, then a friendly error or message. */
async function act(feature: Feature | null, role: Role, fn: (w: Who) => Promise<string | void>): Promise<ActionResult> {
  return result(async () => {
    const user = await actingUser(role);
    if (feature && !hasFeature(user.factory, feature)) throw new UserError(`${FEATURES[feature].label} is switched off in Settings.`);
    const message = await fn({ user, f: user.factoryId, actor: { id: user.id, name: user.name } });
    revalidatePath("/app", "layout");
    return message;
  });
}
const id40 = (v: unknown) => String(v ?? "").slice(0, 40);
const money = (f: FormData, k: string, max = 1_000_000_000) => toMinor(optNum(f, k, max));
const day = (f: FormData, k: string) => optDate(f, k)?.toISOString().slice(0, 10) ?? null;
/** A date-only value for today in India. */
const today = () => new Date(indiaDay());

// Fetch-or-refuse: every record is looked up inside the caller's own workspace.
async function own<T>(row: Promise<T | null>, what: string): Promise<T> {
  const r = await row;
  if (!r) throw new UserError(`${what} not found.`);
  return r;
}
const ownItem = (f: string, id: string) => own(db.item.findFirst({ where: { id: id40(id), factoryId: f } }), "Item");
const ownLot = (f: string, id: string) => own(db.lot.findFirst({ where: { id: id40(id), factoryId: f } }), "Lot");
const ownStore = (f: string, id: string) => own(db.store.findFirst({ where: { id: id40(id), factoryId: f } }), "Store");
const ownStyle = (f: string, id: string) => own(db.style.findFirst({ where: { id: id40(id), factoryId: f } }), "Style");
const ownWorker = (f: string, id: string) => own(db.worker.findFirst({ where: { id: id40(id), factoryId: f } }), "Worker");
const ownCentre = (f: string, id: string) => own(db.workCenter.findFirst({ where: { id: id40(id), factoryId: f } }), "Work centre");
const ownSo = (f: string, id: string) => own(db.saleOrder.findFirst({ where: { id: id40(id), factoryId: f } }), "Order");

// ------------------------------------------------------------------ Settings, approvals, agents, questions

export async function saveModules(form: FormData) {
  return act(null, "approver", async ({ f, actor }) => {
    const off = Object.keys(FEATURES).filter((k) => form.get(`on_${k}`) !== "1");
    await db.factory.update({ where: { id: f }, data: { featuresOff: JSON.stringify(off), autoBuy: form.get("autoBuy") === "1", rateTolerancePct: optNum(form, "rateTolerancePct", 50) ?? 0, qcMaxRejectPct: optNum(form, "qcMaxRejectPct", 100) ?? 4 } });
    await logEvent(f, actor, "factory.updated", off.length ? `modules off: ${off.join(", ")}` : "all modules on");
  });
}

export async function approveMany(form: FormData) {
  return act(null, "approver", async ({ f, actor }) => {
    const send = form.get("then") === "send";
    let done = 0, drafted = 0, unsent = 0;
    const problems: string[] = [];
    for (const key of form.getAll("doc").map(String).slice(0, 50)) {
      const [kind, id] = key.split(":");
      try {
        if (kind === "so") {
          const r = await approveSaleOrder(f, id40(id), actor);
          if (r.approved) done++;
          drafted += r.drafted.length;
        } else if (kind === "po") {
          if (await approvePurchaseOrder(f, id40(id), actor)) {
            done++;
            if (send && !(await sendPurchaseOrder(f, id40(id), actor))) unsent++;
          }
        }
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        problems.push(e.message);
      }
    }
    if (!done && problems.length) throw new UserError(problems[0]);
    if (!done) throw new UserError("Tick at least one item.");
    return [`${done} approved.`, drafted && `${drafted} material POs drafted.`, unsent && `${unsent} not delivered on WhatsApp, so contact those mills yourself.`, problems.length && `${problems.length} skipped: ${problems[0]}`].filter(Boolean).join(" ");
  });
}

export async function runAgentsNow() {
  return act("agents", "approver", async ({ f }) => {
    const n = await runAgents(f);
    return n ? `${n} new suggestion${n === 1 ? "" : "s"}.` : "Checked. Nothing new.";
  });
}
export async function decide(id: string, approve: boolean) {
  return act("agents", "approver", ({ f, actor }) => decideProposal(f, id40(id), approve, actor));
}

export async function ask(_prev: Answer | null, form: FormData): Promise<Answer | null> {
  const user = await actingUser();
  const q = str(form, "q", 300);
  return q ? answer(user.factoryId, q, user.role !== "supervisor") : null;
}

// ------------------------------------------------------------------ Items and stock

const KINDS = ["fabric", "thread", "trim", "packing", "finished"] as const;
const UNITS = ["m", "kg", "pcs", "cone"] as const;

export async function saveItem(form: FormData) {
  return act("materials", "any", async ({ f }) => {
    const id = optStr(form, "id", 40);
    const millId = optStr(form, "millId", 40);
    const mill = millId ? await db.mill.findFirst({ where: { id: millId, factoryId: f } }) : null;
    const gsm = optNum(form, "gsm", 2000);
    const data = { sku: need(form, "sku", "a code", 40).toUpperCase(), name: need(form, "name", "a name", 120), kind: oneOf(form, "kind", KINDS), unit: oneOf(form, "unit", UNITS), color: optStr(form, "color", 60), gsm: gsm ? Math.round(gsm) : null, hsn: optStr(form, "hsn", 8), rateMinor: money(form, "rate", 1_000_000), reorderLevel: optNum(form, "reorderLevel") ?? 0, millId: mill?.id ?? null };
    if (await db.item.findFirst({ where: { factoryId: f, sku: data.sku, ...(id ? { NOT: { id } } : {}) } })) throw new UserError(`${data.sku} is already in the catalogue.`);
    if (id) {
      const item = await ownItem(f, id);
      if (item.unit !== data.unit && (await db.stockMove.count({ where: { itemId: id } }))) throw new UserError("The unit cannot change once there is stock.");
      await db.item.update({ where: { id: item.id }, data });
    } else await db.item.create({ data: { ...data, factoryId: f } });
  });
}
export async function addStore(form: FormData) {
  return act("materials", "approver", async ({ f }) => {
    const name = need(form, "name", "a name", 60);
    await db.store.upsert({ where: { factoryId_name: { factoryId: f, name } }, create: { factoryId: f, name, plant: optStr(form, "plant", 60) }, update: { plant: optStr(form, "plant", 60) } });
  });
}

/** Opening stock and corrections. Setting a counted figure writes the difference to the ledger. */
export async function countStock(form: FormData) {
  return act("materials", "approver", async ({ f, actor }) => {
    const item = await ownItem(f, str(form, "itemId"));
    const store = await ownStore(f, str(form, "storeId"));
    const counted = optNum(form, "counted");
    if (counted == null) throw new UserError("Enter the counted quantity.");
    const batch = optStr(form, "batch", 60);
    const diff = await exclusive(async (tx) => {
      const have = await tx.stockMove.aggregate({ where: { factoryId: f, itemId: item.id, storeId: store.id, batch }, _sum: { qty: true } });
      const d = round3(counted - (have._sum.qty ?? 0));
      if (d) await tx.stockMove.create({ data: { factoryId: f, itemId: item.id, storeId: store.id, batch, qty: d, kind: "adjust", rateMinor: item.rateMinor, note: optStr(form, "note"), byName: actor.name } });
      return d;
    });
    await logEvent(f, actor, "stock.counted", `${item.sku} ${diff >= 0 ? "+" : ""}${diff} ${item.unit}`);
    return diff ? `Adjusted by ${diff > 0 ? "+" : ""}${diff} ${item.unit}.` : "The count matches.";
  });
}

/** "storeId|batch" from the pick list. */
function picked(form: FormData) {
  const [storeId, ...rest] = need(form, "from", "which stock to take", 120).split("|");
  return { storeId, batch: rest.join("|") || null };
}
export async function issueStock(form: FormData) {
  return act("materials", "any", async ({ f, actor }) => {
    const item = await ownItem(f, str(form, "itemId"));
    const lot = await ownLot(f, str(form, "lotId"));
    if (lot.stage === "dispatched") throw new UserError("That lot has been dispatched.");
    const { storeId, batch } = picked(form);
    const qty = needNum(form, "qty", "a quantity");
    await exclusive((tx) => takeOut(tx, { factoryId: f, itemId: item.id, storeId, batch, qty, kind: "issue", lotId: lot.id, byName: actor.name }));
    await logEvent(f, actor, "stock.issued", `${qty} ${item.unit} ${item.sku} to ${lot.number}`);
    return `Issued to ${lot.number}.`;
  });
}
export async function returnStock(form: FormData) {
  return act("materials", "any", async ({ f, actor }) => {
    const item = await ownItem(f, str(form, "itemId"));
    const lot = await ownLot(f, str(form, "lotId"));
    const qty = needNum(form, "qty", "a quantity");
    await exclusive(async (tx) => {
      const moves = await tx.stockMove.groupBy({ by: ["storeId", "batch"], where: { factoryId: f, itemId: item.id, lotId: lot.id, kind: { in: ["issue", "return"] } }, _sum: { qty: true } });
      let left = qty;
      for (const m of moves) {
        const n = Math.min(left, -(m._sum.qty ?? 0));
        if (n <= 0) continue;
        await tx.stockMove.create({ data: { factoryId: f, itemId: item.id, storeId: m.storeId, batch: m.batch, lotId: lot.id, qty: round3(n), kind: "return", rateMinor: item.rateMinor, byName: actor.name } });
        left = round3(left - n);
      }
      if (left > 0) throw new UserError(`Only ${round3(qty - left)} ${item.unit} was issued to ${lot.number}.`);
    });
    return "Returned to the store.";
  });
}
export async function transferStock(form: FormData) {
  return act("materials", "any", async ({ f, actor }) => {
    const item = await ownItem(f, str(form, "itemId"));
    const to = await ownStore(f, str(form, "toStoreId"));
    const { storeId, batch } = picked(form);
    if (storeId === to.id) throw new UserError("Pick a different store to move it to.");
    const qty = needNum(form, "qty", "a quantity");
    await exclusive(async (tx) => {
      const out = await takeOut(tx, { factoryId: f, itemId: item.id, storeId, batch, qty, kind: "transfer", note: `To ${to.name}`, byName: actor.name });
      await tx.stockMove.create({ data: { factoryId: f, itemId: item.id, storeId: to.id, batch, qty, kind: "transfer", rateMinor: out.rateMinor, note: "Transfer in", byName: actor.name } });
    });
    return `Moved to ${to.name}.`;
  });
}

// ------------------------------------------------------------------ Styles and materials

export async function saveStyle(form: FormData) {
  return act("materials", "any", async ({ f }) => {
    const id = optStr(form, "id", 40);
    const name = need(form, "name", "a style name", 120);
    const techPack = optStr(form, "techPack", 5000);
    const data = { name, garmentType: optStr(form, "garmentType", 60), hsn: optStr(form, "hsn", 8), labourMinor: money(form, "labour", 100_000) ?? 0, overheadMinor: money(form, "overhead", 100_000) ?? 0, marginPct: optNum(form, "marginPct", 500) ?? 15, techPack };
    if (!id) {
      const s = await db.style.create({ data: { ...data, factoryId: f, code: str(form, "code", 40).toUpperCase() || (await nextDoc(f, "ST")) } });
      redirect(`/app/styles/${s.id}`);
    }
    const s = await ownStyle(f, id);
    await db.style.update({ where: { id: s.id }, data: { ...data, ...(techPack !== s.techPack ? { techPackVersion: { increment: 1 } } : {}) } });
  });
}
export async function saveBomLine(styleId: string, form: FormData) {
  return act("materials", "any", async ({ f }) => {
    const style = await ownStyle(f, styleId);
    const item = await ownItem(f, str(form, "itemId"));
    if (item.kind === "finished") throw new UserError("A finished garment cannot be a material.");
    const qtyPer = needNum(form, "qtyPer", "the quantity per piece", 10_000);
    const wastagePct = optNum(form, "wastagePct", 100) ?? 0;
    await db.bomLine.upsert({ where: { styleId_itemId: { styleId: style.id, itemId: item.id } }, create: { styleId: style.id, itemId: item.id, qtyPer, wastagePct }, update: { qtyPer, wastagePct } });
  });
}
export async function removeBomLine(id: string) {
  return act("materials", "any", async ({ f }) => {
    await db.bomLine.deleteMany({ where: { id: id40(id), style: { factoryId: f } } });
    return "Removed.";
  });
}
export async function setUpStyle(orderId: string) {
  return act("materials", "any", async ({ f }) => {
    const so = await ownSo(f, orderId);
    const id = await ensureStyle(f, so.id);
    if (!id) throw new UserError("Set the garment type and fabric on the order first, or pick a style.");
    redirect(`/app/styles/${id}`);
  });
}
export async function draftMissing(orderId: string | null) {
  return act("materials", "any", async ({ f, actor }) => {
    const made = await draftShortages(f, actor, orderId ? id40(orderId) : undefined);
    return made.length ? `${made.length} PO${made.length === 1 ? "" : "s"} drafted for approval.` : "Nothing is short.";
  });
}

/** Voice note, typed list or pasted email -> one draft PO per line, matched to the catalogue. */
export async function buyFromNote(form: FormData) {
  return act(null, "any", async ({ f, actor }) => {
    const text = need(form, "transcript", "or record what to buy", 8000);
    const [mills, open, items] = await Promise.all([
      db.mill.findMany({ where: { factoryId: f } }),
      db.saleOrder.findMany({ where: { factoryId: f, status: { in: ["draft", "approved", "in_production"] } }, select: { id: true, number: true, styleName: true }, take: 100 }),
      db.item.findMany({ where: { factoryId: f, kind: { not: "finished" } } }),
    ]);
    const draft = await draftBuyNote(f, text, mills.map((m) => ({ name: m.name, fabrics: m.fabrics, defaultRate: m.defaultRateMinor == null ? null : m.defaultRateMinor / 100 })), open.map((o) => `${o.number} (${o.styleName})`));
    const d = draft.data;
    const lines = d.lines.filter((l) => l.quantity > 0 && l.quantity <= 10_000_000);
    if (!lines.length) throw new UserError('No item with a quantity was found. Say it like "200 metres cotton, 500 pieces zip number 5".');
    const named = d.supplier ? mills.find((m) => m.name.toLowerCase() === d.supplier!.toLowerCase()) : undefined;
    const so = d.linkedOrderNumber ? open.find((o) => o.number === d.linkedOrderNumber!.toUpperCase()) : undefined;
    const source = str(form, "source") === "email" ? "email" : "voice";
    const ids: string[] = [];
    for (const l of lines) {
      const hit = matchItem(l.text, items);
      const same = hit && hit.item.unit === l.unit ? hit : null; // never book metres against an item kept in kilos
      const mill = named ?? mills.find((m) => m.id === same?.item.millId) ?? mills.find((m) => (m.fabrics ?? "").split(",").map((x) => x.trim().toLowerCase()).some((x) => x && l.text.toLowerCase().includes(x)));
      const po = await db.purchaseOrder.create({
        data: {
          factoryId: f, number: await nextNumber(f, "po"), millId: mill?.id, millName: mill?.name ?? d.supplier?.slice(0, 120), saleOrderId: so?.id, itemId: same?.item.id,
          fabric: (same?.item.name ?? l.text).slice(0, 80), color: same?.item.color, gsm: l.gsm && l.gsm < 2000 ? l.gsm : same?.item.gsm, quantity: l.quantity, unit: l.unit,
          rateMinor: toMinor(l.rate) ?? same?.item.rateMinor ?? null, needBy: d.needBy && !Number.isNaN(Date.parse(d.needBy)) ? new Date(d.needBy) : null, source, rawInput: text,
          aiNotes: engineNote(draft, same ? `Matched to ${same.item.sku}, ${Math.round(same.score * 100)}% sure.` : `"${l.text}" is not in your catalogue, so it was kept as written.`),
        },
      });
      ids.push(po.id);
    }
    await logEvent(f, actor, "po.drafted", `${ids.length} from ${source === "email" ? "an email" : "a voice note"}`);
    redirect(ids.length === 1 ? `/app/purchase-orders/${ids[0]}` : "/app/approvals");
  });
}

/** Server-side speech to text, for browsers without it and for languages they handle badly. */
export async function transcribeNote(form: FormData): Promise<{ text?: string; error?: string }> {
  const user = await actingUser();
  const file = form.get("audio");
  if (!(file instanceof File) || !file.size || file.size > 8 * 1024 * 1024) return { error: "The recording was empty or too long." };
  if (!aiEnabled()) return { error: "Speech to text needs a Groq key. Type the note instead." };
  const text = await transcribe(user.factoryId, Buffer.from(await file.arrayBuffer()), file.type || "audio/webm");
  return text ? { text } : { error: "The recording could not be read. Try again, or type the note." };
}

// ------------------------------------------------------------------ Gate entry and supplier bills

export type Scan = { error?: string; note?: string; fields?: Record<string, string> };
export async function scanBill(form: FormData): Promise<Scan> {
  const user = await actingUser();
  try {
    const up = await readUpload(form);
    if (!up) return { error: "Choose a photo or PDF of the bill." };
    if (!aiEnabled()) return { error: "Reading bills from a photo needs an AI key. Type the details below instead." };
    if (!canRead(up.attachment.mediaType)) return { error: "This AI provider cannot read PDFs. Upload a photo or screenshot of the bill." };
    const r = await scanSupplierBill(user.factoryId, up.attachment);
    if (r.engine === "rules") return { error: `The bill could not be read. ${r.note ?? ""}`.trim() };
    const d = r.data;
    const pos = await db.purchaseOrder.findMany({ where: { factoryId: user.factoryId, status: { in: ["approved", "sent", "part_received"] } }, include: { mill: true } });
    const supplier = d.supplier?.toLowerCase().split(/\s+/)[0];
    const po = pos.find((p) => p.number === d.poNumber?.toUpperCase()) ?? (() => {
      const same = pos.filter((p) => (d.supplierGstin && p.mill?.gstin === d.supplierGstin) || (supplier && p.millName?.toLowerCase().startsWith(supplier)));
      return same.length === 1 ? same[0] : undefined;
    })();
    const t = (v: string | number | null) => (v == null ? "" : String(v).slice(0, 120));
    return {
      note: po ? `Read from the bill and matched to ${po.number}. Check every field.` : "Read from the bill. No purchase order matched, so pick one.",
      fields: { poId: po?.id ?? "", billNumber: t(d.billNumber), billDate: /^\d{4}-\d{2}-\d{2}$/.test(d.billDate ?? "") ? d.billDate! : "", received: t(d.quantity), rate: t(d.rate), gst: t(d.gst), taxable: t(d.taxable), supplierGstin: t(d.supplierGstin), vehicle: t(d.vehicle) },
    };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

export async function receiveGoods(form: FormData) {
  return act("goodsIn", "any", async ({ user, f, actor }) => {
    const po = await own(db.purchaseOrder.findFirst({ where: { id: str(form, "poId", 40), factoryId: f }, include: { mill: true } }), "Purchase order");
    if (!["approved", "sent", "part_received"].includes(po.status)) throw new UserError(`${po.number} is ${po.status.replace("_", " ")}, so nothing can be received against it.`);
    const received = needNum(form, "received", "the quantity received");
    const rejected = optNum(form, "rejected") ?? 0;
    if (rejected > received) throw new UserError("More rejected than received.");
    const billNumber = optStr(form, "billNumber", 40)?.toUpperCase() ?? null;
    const supplier = po.millName ?? po.mill?.name ?? "Unknown supplier";
    const rateMinor = money(form, "rate", 1_000_000);
    const billGstin = optStr(form, "supplierGstin", 15)?.toUpperCase() ?? po.mill?.gstin ?? null;
    if (billNumber) {
      if (await db.supplierBill.findFirst({ where: { factoryId: f, supplier, number: billNumber } })) throw new UserError(`Bill ${billNumber} from ${supplier} is already entered.`);
      if (!rateMinor && !money(form, "taxable")) throw new UserError("Enter the rate on the bill.");
    }
    const item = po.itemId ? await ownItem(f, po.itemId) : await ensureItem(f, { sku: fabricSku(po.fabric, po.color, po.unit), name: [po.color, po.fabric].filter(Boolean).join(" "), kind: "fabric", unit: po.unit, color: po.color });
    const storeId = optStr(form, "storeId", 40);
    const store = storeId ? await ownStore(f, storeId) : await getStore(f, MAIN_STORE);
    const accepted = round3(received - rejected);
    const pct = optNum(form, "shrinkagePct", 100);
    const gsm = optNum(form, "gsm", 2000);

    const out = await exclusive(async (tx) => {
      const prior = await tx.goodsReceipt.aggregate({ where: { poId: po.id }, _sum: { received: true, rejected: true } });
      const goodSoFar = round3((prior._sum.received ?? 0) - (prior._sum.rejected ?? 0) + accepted);
      const number = await nextDoc(f, "GRN", tx);
      const batch = optStr(form, "batch", 60) ?? number;
      const grn = await tx.goodsReceipt.create({ data: { factoryId: f, number, poId: po.id, itemId: item.id, received, rejected, batch, shade: optStr(form, "shade", 40), shrinkagePct: pct, gsm: gsm ? Math.round(gsm) : null, qcNote: optStr(form, "qcNote", 500), vehicle: optStr(form, "vehicle", 30), byName: actor.name } });
      if (accepted > 0) await tx.stockMove.create({ data: { factoryId: f, itemId: item.id, storeId: store.id, qty: accepted, kind: "receipt", rateMinor: rateMinor ?? po.rateMinor, batch, receiptId: grn.id, byName: actor.name } });
      const complete = goodSoFar >= po.quantity || form.get("complete") === "1";
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { itemId: item.id, status: complete ? "received" : "part_received", receivedAt: complete ? new Date() : null } });
      let flag: string | null = null;
      if (billNumber) {
        const flags: string[] = [];
        const limit = po.rateMinor == null ? null : po.rateMinor * (1 + user.factory.rateTolerancePct / 100);
        if (rateMinor && limit != null && rateMinor > limit) flags.push(`Rate ${fmtMoney(rateMinor)} is above the PO rate ${fmtMoney(po.rateMinor)}`);
        if (goodSoFar + rejected > po.quantity * 1.02) flags.push(`Quantity is above the PO (${round3(goodSoFar)} against ${po.quantity} ${po.unit})`);
        if (rejected > 0) flags.push(`${rejected} ${po.unit} was rejected: ask for a debit note`);
        if (billGstin && po.mill?.gstin && billGstin !== po.mill.gstin) flags.push("GSTIN differs from the one saved for this mill");
        flag = flags.join(". ") || null;
        const billDate = optDate(form, "billDate") ?? today();
        await tx.supplierBill.create({ data: { factoryId: f, number: billNumber, millId: po.millId, supplier, supplierGstin: billGstin, poId: po.id, billDate, dueDate: optDate(form, "dueDate") ?? new Date(billDate.getTime() + 30 * 86_400_000), qty: received, rateMinor, taxableMinor: money(form, "taxable") ?? Math.round((rateMinor ?? 0) * received), gstMinor: money(form, "gst") ?? 0, flag } });
      }
      return { number, flag, complete };
    });
    await logEvent(f, actor, "grn.created", `${out.number} for ${po.number}: ${accepted} ${po.unit} accepted${rejected ? `, ${rejected} rejected` : ""}`);
    return `${out.number} saved. ${accepted} ${po.unit} added to ${store.name}.${out.flag ? ` Flagged: ${out.flag}.` : ""}`;
  });
}

// ------------------------------------------------------------------ Invoices, payments, expenses

export async function createInvoice(form: FormData) {
  return act("invoicing", "approver", async ({ user, f, actor }) => {
    const seller = stateOf(user.factory.gstin);
    if (!seller || !validGstin(user.factory.gstin)) throw new UserError("Add your own valid GSTIN in Settings first.");
    const so = await own(db.saleOrder.findFirst({ where: { id: str(form, "saleOrderId", 40), factoryId: f }, include: { buyer: true, style: true } }), "Order");
    if (["draft", "cancelled"].includes(so.status)) throw new UserError("Approve the order before invoicing it.");
    if (so.currency !== "INR") throw new UserError("Only rupee orders can be invoiced here. Export invoices need your accountant.");
    const qty = Math.round(needNum(form, "qty", "how many pieces"));
    const rateMinor = money(form, "rate", 1_000_000);
    if (!rateMinor) throw new UserError("Enter the price per piece.");
    const gstPct = optNum(form, "gstPct", 100) ?? -1;
    if (!GST_RATES.includes(gstPct)) throw new UserError("Pick a GST rate.");
    const hsn = need(form, "hsn", "the HSN code", 8);
    if (!/^\d{4}(\d{2}){0,2}$/.test(hsn)) throw new UserError("An HSN code has 4, 6 or 8 digits.");
    const pos = str(form, "placeOfSupply", 2) || stateOf(so.buyer?.gstin) || "";
    if (!(pos in GST_STATES)) throw new UserError("Pick the place of supply.");
    const invoiceDate = optDate(form, "invoiceDate") ?? today();
    if (invoiceDate.getTime() > today().getTime()) throw new UserError("The invoice date is in the future.");
    const taxableMinor = qty * rateMinor;
    if (taxableMinor > 2_000_000_000) throw new UserError("One invoice can be at most ₹2 crore. Split it.");
    const inv = await exclusive(async (tx) => {
      const done = await tx.invoice.aggregate({ where: { saleOrderId: so.id, status: "issued" }, _sum: { qty: true } });
      const left = so.quantity - (done._sum.qty ?? 0);
      if (qty > left) throw new UserError(`Only ${left} pieces of ${so.number} are left to invoice.`);
      // GST needs an unbroken series for each financial year, at most 16 characters.
      const fy = financialYear(new Date(invoiceDate.getTime()));
      const c = await tx.counter.upsert({ where: { factoryId_kind: { factoryId: f, kind: `INV/${fy}` } }, create: { factoryId: f, kind: `INV/${fy}`, seq: 1 }, update: { seq: { increment: 1 } } });
      return tx.invoice.create({
        data: {
          factoryId: f, number: `INV/${fy}/${String(c.seq).padStart(4, "0")}`, saleOrderId: so.id, buyerName: so.buyer?.name ?? so.buyerName ?? "Cash sale", buyerGstin: so.buyer?.gstin, buyerAddress: [so.buyer?.address, so.buyer?.pincode].filter(Boolean).join(" ") || null,
          placeOfSupply: pos, invoiceDate, dueDate: new Date(invoiceDate.getTime() + (so.buyer?.creditDays ?? 30) * 86_400_000), description: `${so.styleName} (${so.number})`, hsn, qty, rateMinor, taxableMinor, gstPct, ...splitGst(taxableMinor, gstPct, seller, pos),
        },
      });
    });
    await logEvent(f, actor, "invoice.issued", `${inv.number} ${fmtMoney(inv.totalMinor)} to ${inv.buyerName}`);
    redirect(`/app/invoices/${inv.id}`);
  });
}
const ownInvoice = (f: string, id: string) => own(db.invoice.findFirst({ where: { id: id40(id), factoryId: f }, include: { payments: true, factory: true } }), "Invoice");

export async function cancelInvoice(id: string) {
  return act("invoicing", "approver", async ({ f, actor }) => {
    const inv = await ownInvoice(f, id);
    if (inv.payments.length) throw new UserError("Money has been received against this invoice, so it cannot be cancelled.");
    if (inv.irnMode === "portal") throw new UserError("Cancel the IRN on the e-invoice portal first (within 24 hours), or issue a credit note.");
    await db.invoice.update({ where: { id: inv.id }, data: { status: "cancelled" } });
    await logEvent(f, actor, "invoice.cancelled", inv.number);
    return "Cancelled. The number stays used, as GST requires.";
  });
}
/** Practice IRN: same length and recipe as a real one, always labelled as a test. */
export async function mockIrn(id: string) {
  return act("invoicing", "approver", async ({ f }) => {
    const inv = await ownInvoice(f, id);
    if (inv.irnMode === "portal") throw new UserError("This invoice already has a real IRN.");
    const irn = crypto.createHash("sha256").update(`${inv.factory.gstin}20${financialYear(inv.invoiceDate)}INV${inv.number}`).digest("hex");
    await db.invoice.update({ where: { id: inv.id }, data: { irn, irnMode: "mock", ackNo: null, signedQr: null } });
    return "Test IRN added. It is not valid for GST.";
  });
}
export async function savePortalIrn(id: string, form: FormData) {
  return act("invoicing", "approver", async ({ f, actor }) => {
    const inv = await ownInvoice(f, id);
    const irn = str(form, "irn", 64).toLowerCase();
    const eway = str(form, "ewayBill", 12);
    if (irn && !/^[0-9a-f]{64}$/.test(irn)) throw new UserError("An IRN is 64 characters, digits and a to f.");
    if (eway && !/^\d{12}$/.test(eway)) throw new UserError("An e-way bill number has 12 digits.");
    if (!irn && !eway) throw new UserError("Enter the IRN or the e-way bill number.");
    await db.invoice.update({ where: { id: inv.id }, data: { ...(irn ? { irn, irnMode: "portal", ackNo: optStr(form, "ackNo", 20), signedQr: optStr(form, "signedQr", 3000) } : {}), ...(eway ? { ewayBill: eway } : {}) } });
    await logEvent(f, actor, "invoice.irn", inv.number);
  });
}

const MODES = ["bank", "upi", "cash", "cheque"] as const;
export async function recordPayment(form: FormData) {
  return act("invoicing", "approver", async ({ f, actor }) => {
    const amountMinor = money(form, "amount");
    if (!amountMinor) throw new UserError("Enter the amount.");
    const [kind, id] = need(form, "against", "what this pays", 60).split(":");
    const data = { factoryId: f, amountMinor, mode: oneOf(form, "mode", MODES, "bank"), reference: optStr(form, "reference", 60), paidAt: optDate(form, "paidAt") ?? today() };
    const label = await exclusive(async (tx) => {
      const paid = (rows: { amountMinor: number }[]) => rows.reduce((a, p) => a + p.amountMinor, 0);
      if (kind === "inv") {
        const inv = await tx.invoice.findFirst({ where: { id: id40(id), factoryId: f, status: "issued" }, include: { payments: true } });
        if (!inv) throw new UserError("Invoice not found.");
        const left = inv.totalMinor - paid(inv.payments);
        if (amountMinor > left) throw new UserError(`Only ${fmtMoney(left)} is due on ${inv.number}.`);
        await tx.payment.create({ data: { ...data, direction: "in", invoiceId: inv.id } });
        return `${fmtMoney(amountMinor)} from ${inv.buyerName}`;
      }
      const bill = await tx.supplierBill.findFirst({ where: { id: id40(id), factoryId: f, status: "open" }, include: { payments: true } });
      if (!bill) throw new UserError("Bill not found.");
      const left = bill.taxableMinor + bill.gstMinor - paid(bill.payments);
      if (amountMinor > left) throw new UserError(`Only ${fmtMoney(left)} is due on ${bill.number}.`);
      await tx.payment.create({ data: { ...data, direction: "out", billId: bill.id } });
      return `${fmtMoney(amountMinor)} to ${bill.supplier}`;
    });
    await logEvent(f, actor, "payment.recorded", label);
    return `Recorded ${label}.`;
  });
}
export async function clearBillFlag(id: string) {
  return act("goodsIn", "approver", async ({ f, actor }) => {
    const b = await own(db.supplierBill.findFirst({ where: { id: id40(id), factoryId: f } }), "Bill");
    await db.supplierBill.update({ where: { id: b.id }, data: { flag: null } });
    await logEvent(f, actor, "bill.accepted", `${b.supplier} ${b.number}: ${b.flag ?? ""}`);
    return "Accepted.";
  });
}
export async function addExpense(form: FormData) {
  return act("invoicing", "any", async ({ f, actor }) => {
    const amountMinor = money(form, "amount", 10_000_000);
    if (!amountMinor) throw new UserError("Enter the amount.");
    await db.expense.create({ data: { factoryId: f, category: str(form, "category", 40) || "Other", note: optStr(form, "note"), amountMinor, spentAt: optDate(form, "spentAt") ?? today(), byName: actor.name } });
    await logEvent(f, actor, "expense.added", fmtMoney(amountMinor));
  });
}

// ------------------------------------------------------------------ Planning

export async function saveCentre(form: FormData) {
  return act("planning", "approver", async ({ f }) => {
    const name = need(form, "name", "a name", 60);
    const data = { stage: oneOf(form, "stage", STAGES), capacityPerDay: Math.round(needNum(form, "capacityPerDay", "pieces per day", 100_000)), plant: optStr(form, "plant", 60) };
    await db.workCenter.upsert({ where: { factoryId_name: { factoryId: f, name } }, create: { factoryId: f, name, ...data }, update: data });
  });
}
/** Rebuild the plan: started cards stay, the rest is spread again over the work centres, earliest ship date first. */
export async function planProduction() {
  return act("planning", "approver", async ({ f, actor }) => {
    const [centres, lots] = await Promise.all([
      db.workCenter.findMany({ where: { factoryId: f }, orderBy: { name: "asc" } }),
      db.lot.findMany({ where: { factoryId: f, stage: { notIn: ["dispatched", "packed"] } }, include: { saleOrder: true } }),
    ]);
    if (!centres.length) throw new UserError("Add your work centres first.");
    lots.sort((a, b) => (a.saleOrder.shipDate?.getTime() ?? Infinity) - (b.saleOrder.shipDate?.getTime() ?? Infinity) || a.number.localeCompare(b.number));
    const now = indiaDay();
    const made = await exclusive(async (tx) => {
      await tx.jobCard.deleteMany({ where: { factoryId: f, done: 0 } });
      const kept = await tx.jobCard.findMany({ where: { factoryId: f } });
      const free = new Map(centres.map((c) => [c.id, now]));
      for (const k of kept) if (k.done < k.qty && k.endDay >= free.get(k.workCenterId)!) free.set(k.workCenterId, addDays(k.endDay, 1));
      let n = 0;
      for (const lot of lots) {
        let notBefore = now;
        const done = { cutting: lot.cut, stitching: lot.stitched, finishing: lot.finished, packing: lot.packed };
        for (const stage of STAGES) {
          const carded = kept.filter((k) => k.lotId === lot.id && k.stage === stage).reduce((a, k) => a + k.qty - k.done, 0);
          const slots = balance(lot.targetQty - done[stage] - carded, centres.filter((c) => c.stage === stage).map((c) => ({ id: c.id, capacityPerDay: c.capacityPerDay, freeFrom: free.get(c.id)! })), notBefore);
          for (const s of slots) {
            await tx.jobCard.create({ data: { factoryId: f, number: await nextDoc(f, "JC", tx), lotId: lot.id, stage, ...s } });
            free.set(s.workCenterId, addDays(s.endDay, 1));
            n++;
          }
          // The next stage can begin a day after this one, on the first pieces through.
          if (slots.length) notBefore = addDays(slots.map((s) => s.startDay).sort()[0], 1);
        }
      }
      return n;
    });
    await logEvent(f, actor, "plan.rebuilt", `${made} job cards for ${lots.length} lots`);
    const missing = STAGES.filter((s) => !centres.some((c) => c.stage === s));
    return `${made} job cards planned.${missing.length ? ` No work centre for ${missing.join(", ")}, so those stages are not planned.` : ""}`;
  });
}
export async function addDowntime(form: FormData) {
  return act("planning", "any", async ({ f, actor }) => {
    const c = await ownCentre(f, str(form, "workCenterId"));
    const minutes = Math.round(needNum(form, "minutes", "how many minutes", 1440));
    await db.downtime.create({ data: { factoryId: f, workCenterId: c.id, reason: need(form, "reason", "a reason", 60), minutes, day: day(form, "day") ?? indiaDay(), byName: actor.name } });
  });
}
export async function setLotPlant(lotId: string, form: FormData) {
  return act("planning", "approver", async ({ f }) => {
    const lot = await ownLot(f, lotId);
    await db.lot.update({ where: { id: lot.id }, data: { plant: optStr(form, "plant", 60) } });
  });
}

// ------------------------------------------------------------------ Quality

export async function addCheck(form: FormData) {
  return act("quality", "any", async ({ user, f, actor }) => {
    const lot = await ownLot(f, str(form, "lotId"));
    if (lot.stage === "dispatched") throw new UserError("That lot has already left.");
    const stage = oneOf(form, "stage", [...STAGES, "final"] as const);
    const checked = Math.round(needNum(form, "checked", "how many were checked", lot.targetQty));
    const rejected = Math.round(optNum(form, "rejected") ?? 0);
    const rework = Math.round(optNum(form, "rework") ?? 0);
    if (rejected + rework > checked) throw new UserError("More faulty pieces than were checked.");
    // The final check follows the AQL 2.5 table; checks along the way use your own limit.
    const plan = aqlPlan(lot.targetQty);
    if (stage === "final" && checked < plan.sample) throw new UserError(`Check at least ${plan.sample} pieces for a lot of ${lot.targetQty}.`);
    const allowed = stage === "final" ? plan.accept : (checked * user.factory.qcMaxRejectPct) / 100;
    const faulty = stage === "final" ? rejected + rework : rejected;
    const failed = faulty > allowed;
    await db.$transaction([
      db.qcCheck.create({ data: { factoryId: f, lotId: lot.id, stage, checked, rejected, rework, defects: JSON.stringify(str(form, "defects", 300).split(",").map((x) => x.trim()).filter(Boolean).slice(0, 10)), result: failed ? "fail" : "pass", note: optStr(form, "note", 500), byName: actor.name } }),
      ...(failed ? [db.lot.update({ where: { id: lot.id }, data: { onHold: true } })] : []),
    ]);
    await logEvent(f, actor, failed ? "qc.failed" : "qc.passed", `${lot.number} ${stage}: ${faulty} of ${checked} faulty`);
    return failed ? `Failed. ${lot.number} is on hold and cannot be dispatched.` : "Passed.";
  });
}
export async function releaseLot(lotId: string, form: FormData) {
  return act("quality", "approver", async ({ f, actor }) => {
    const lot = await ownLot(f, lotId);
    const why = need(form, "why", "what was done to fix it", 200);
    await db.lot.update({ where: { id: lot.id }, data: { onHold: false } });
    await logEvent(f, actor, "qc.released", `${lot.number}: ${why}`);
    return `${lot.number} released.`;
  });
}

// ------------------------------------------------------------------ People

const SKILLS = [...STAGES, "helper"] as const;
export async function saveWorker(form: FormData) {
  return act("people", "approver", async ({ f, actor }) => {
    const id = optStr(form, "id", 40);
    const rawPhone = str(form, "phone", 20);
    const phone = normalisePhone(rawPhone);
    if (rawPhone && !phone) throw new UserError("That phone number does not look right.");
    if (phone) {
      const [w, u] = await Promise.all([db.worker.findFirst({ where: { factoryId: f, phone, ...(id ? { NOT: { id } } : {}) } }), db.user.findFirst({ where: { factoryId: f, phone } })]);
      if (w || u) throw new UserError(`${(w ?? u)!.name} already uses that number.`);
    }
    const data = { name: need(form, "name", "a name", 80), phone, language: oneOf(form, "language", ["hi", "en"] as const, "hi"), skill: oneOf(form, "skill", SKILLS), wageType: oneOf(form, "wageType", ["daily", "piece", "monthly"] as const), wageMinor: money(form, "wage", 1_000_000) ?? 0, plant: optStr(form, "plant", 60), active: id ? form.get("active") === "1" : true };
    if (id) await db.worker.update({ where: { id: (await ownWorker(f, id)).id }, data });
    else await db.worker.create({ data: { ...data, factoryId: f } });
    await logEvent(f, actor, "worker.saved", data.name);
  });
}
export async function markDay(form: FormData) {
  return act("people", "any", async ({ f }) => {
    const d = day(form, "day") ?? indiaDay();
    if (d > indiaDay()) throw new UserError("That day has not come yet.");
    const workers = await db.worker.findMany({ where: { factoryId: f, active: true }, select: { id: true } });
    let n = 0;
    for (const w of workers) {
      const status = str(form, `s_${w.id}`, 10);
      if (!["present", "half", "absent", "leave"].includes(status)) continue;
      const overtimeHours = Math.min(12, optNum(form, `o_${w.id}`, 12) ?? 0);
      await db.attendance.upsert({ where: { workerId_day: { workerId: w.id, day: d } }, create: { factoryId: f, workerId: w.id, day: d, status, overtimeHours }, update: { status, overtimeHours } });
      n++;
    }
    return `Saved for ${n} people.`;
  });
}
export async function addTask(form: FormData) {
  return act("people", "any", async ({ user, f, actor }) => {
    const w = await ownWorker(f, str(form, "workerId"));
    const lotId = optStr(form, "lotId", 40);
    const lot = lotId ? await ownLot(f, lotId) : null;
    const t = await db.task.create({ data: { factoryId: f, number: await nextDoc(f, "TASK"), title: need(form, "title", "what to do", 200), workerId: w.id, lotId: lot?.id, dueAt: optDate(form, "dueAt") } });
    let sent = false;
    if (w.phone && hasFeature(user.factory, "whatsapp")) {
      sent = await notify(user.factory, w.phone, SAY.tasks[langOf(w)](`• ${t.number}: ${t.title}${lot ? ` (${lot.number})` : ""}`), actor.name);
      if (sent) await db.task.update({ where: { id: t.id }, data: { notified: true } });
    }
    return `${t.number} given to ${w.name}${sent ? " on WhatsApp" : ". Not sent on WhatsApp, so tell them"}.`;
  });
}
export async function finishTask(id: string) {
  return act("people", "any", async ({ f }) => {
    const { count } = await db.task.updateMany({ where: { id: id40(id), factoryId: f, status: "open" }, data: { status: "done", doneAt: new Date() } });
    if (!count) throw new UserError("That task is not open any more.");
    return "Done.";
  });
}
export async function addWageEntry(form: FormData) {
  return act("people", "approver", async ({ f, actor }) => {
    const w = await ownWorker(f, str(form, "workerId"));
    const kind = oneOf(form, "kind", ["advance", "bonus", "deduction", "paid"] as const);
    const amountMinor = money(form, "amount", 10_000_000);
    if (!amountMinor) throw new UserError("Enter the amount.");
    const month = str(form, "month", 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new UserError("Pick the month.");
    await db.wageEntry.create({ data: { factoryId: f, workerId: w.id, kind, amountMinor, month, note: optStr(form, "note") } });
    await logEvent(f, actor, `wage.${kind}`, `${w.name} ${fmtMoney(amountMinor)}`);
  });
}
/** Pieces made by one worker, entered by a supervisor: feeds the lot and the worker's pay together. */
export async function countForWorker(form: FormData) {
  return act("people", "any", async ({ f }) => {
    const w = await ownWorker(f, str(form, "workerId"));
    const { applyProduction } = await import("@/lib/production");
    const r = await applyProduction({ factoryId: f, lotId: str(form, "lotId", 40), stage: oneOf(form, "stage", STAGES), qty: needNum(form, "qty", "how many pieces", 100_000), byName: w.name, source: "app", workerId: w.id });
    if (!r.ok) throw new UserError(`${r.error}.`);
    return `${r.added} pieces recorded for ${w.name}.`;
  });
}

// ------------------------------------------------------------------ Job work, dispatch, merchandising

export async function sendJobWork(form: FormData) {
  return act("jobwork", "any", async ({ f, actor }) => {
    const lotId = optStr(form, "lotId", 40);
    const lot = lotId ? await ownLot(f, lotId) : null;
    const gstin = str(form, "vendorGstin", 15).toUpperCase();
    if (gstin && !validGstin(gstin)) throw new UserError("That GSTIN is not valid.");
    const j = await db.jobWork.create({ data: { factoryId: f, number: await nextDoc(f, "JW"), lotId: lot?.id, vendor: need(form, "vendor", "the job worker", 120), vendorGstin: gstin || null, process: need(form, "process", "the process", 60), description: str(form, "description", 200) || "Cut garment panels", hsn: optStr(form, "hsn", 8), qtySent: Math.round(needNum(form, "qtySent", "how many pieces", 1_000_000)), valueMinor: money(form, "value") ?? 0, rateMinor: money(form, "rate", 100_000) ?? 0, sentAt: optDate(form, "sentAt") ?? today(), dueAt: optDate(form, "dueAt") } });
    await logEvent(f, actor, "jobwork.sent", `${j.number} ${j.qtySent} pcs to ${j.vendor}`);
    return `Challan ${j.number} created.`;
  });
}
export async function receiveJobWork(id: string, form: FormData) {
  return act("jobwork", "any", async ({ f, actor }) => {
    const back = Math.round(optNum(form, "back") ?? 0);
    const loss = Math.round(optNum(form, "loss") ?? 0);
    if (!back && !loss) throw new UserError("Enter pieces returned or lost.");
    const j = await exclusive(async (tx) => {
      const row = await tx.jobWork.findFirst({ where: { id: id40(id), factoryId: f } });
      if (!row) throw new UserError("Challan not found.");
      const left = row.qtySent - row.qtyBack - row.qtyLoss;
      if (back + loss > left) throw new UserError(`Only ${left} pieces are still out.`);
      return tx.jobWork.update({ where: { id: row.id }, data: { qtyBack: { increment: back }, qtyLoss: { increment: loss }, closedAt: back + loss === left ? new Date() : null } });
    });
    await logEvent(f, actor, "jobwork.received", `${j.number}: ${back} back${loss ? `, ${loss} lost` : ""}`);
    return j.closedAt ? "All pieces accounted for." : "Saved.";
  });
}
export async function dispatchWithTransport(form: FormData) {
  return act(null, "approver", async ({ f, actor }) => {
    const r = await shipLot(f, need(form, "lotId", "a lot", 40), actor.name, { carrier: optStr(form, "carrier", 80), vehicle: optStr(form, "vehicle", 20)?.toUpperCase(), lrNumber: optStr(form, "lrNumber", 40), cartons: Math.max(1, Math.round(optNum(form, "cartons", 100_000) ?? 1)) });
    if (!r.ok) throw new UserError(r.error);
    await logEvent(f, actor, "lot.dispatched", `${r.lot.number} on ${r.shipment.number}`);
    return `${r.shipment.number} dispatched.`;
  });
}
export async function markDelivered(id: string) {
  return act(null, "any", async ({ f }) => {
    const { count } = await db.shipment.updateMany({ where: { id: id40(id), factoryId: f, status: "dispatched" }, data: { status: "delivered", deliveredAt: new Date() } });
    if (!count) throw new UserError("That shipment is already marked delivered or does not exist.");
    return "Delivered.";
  });
}
export async function toggleMilestone(id: string) {
  return act("merchandising", "any", async ({ f }) => {
    const m = await own(db.milestone.findFirst({ where: { id: id40(id), factoryId: f } }), "Step");
    await db.milestone.update({ where: { id: m.id }, data: { doneAt: m.doneAt ? null : new Date() } });
  });
}
export async function saveSample(form: FormData) {
  return act("merchandising", "any", async ({ f }) => {
    const id = optStr(form, "id", 40);
    const status = oneOf(form, "status", ["making", "sent", "approved", "changes"] as const, "making");
    if (id) {
      const s = await own(db.sample.findFirst({ where: { id, factoryId: f } }), "Sample");
      // Sending again after changes were asked for is a new revision.
      await db.sample.update({ where: { id: s.id }, data: { status, comments: optStr(form, "comments", 1000), ...(s.status === "changes" && status !== "changes" ? { revision: { increment: 1 } } : {}) } });
      return;
    }
    const so = await ownSo(f, str(form, "saleOrderId"));
    await db.sample.create({ data: { factoryId: f, saleOrderId: so.id, styleId: so.styleId, kind: oneOf(form, "kind", ["proto", "fit", "size_set", "pre_production", "shipment"] as const), status, dueAt: optDate(form, "dueAt"), comments: optStr(form, "comments", 1000) } });
  });
}

// ------------------------------------------------------------------ Supplier page

export async function setPortal(millId: string, on: boolean) {
  return act("whatsapp", "approver", async ({ f, actor }) => {
    const m = await own(db.mill.findFirst({ where: { id: id40(millId), factoryId: f } }), "Mill");
    await db.mill.update({ where: { id: m.id }, data: { portalToken: on ? randomToken(32) : null } });
    await logEvent(f, actor, on ? "mill.link_created" : "mill.link_removed", m.name);
    return on ? "New link created. Any earlier link has stopped working." : "Link switched off.";
  });
}
export async function pickList(itemId: string) {
  const user = await actingUser();
  return batches(user.factoryId, id40(itemId));
}

/** Factory OS end to end against a real database: stock, buying, invoicing, pay, planning, quality and WhatsApp. */
import { beforeAll, describe, expect, it } from "vitest";
import "./helpers/next-mocks";
import { NextRequest } from "next/server";
import { GET as einvoice } from "@/app/api/export/einvoice/route";
import { GET as report } from "@/app/api/export/report/route";
import { GET as agentsCron } from "@/app/api/cron/agents/route";
import * as a from "@/app/app/factory-actions";
import { supplierUpdate } from "@/app/v/[token]/actions";
import { runAgents } from "@/lib/agents";
import { approveSaleOrder } from "@/lib/approvals";
import { db } from "@/lib/db";
import { indiaDay } from "@/lib/gst";
import { handleInbound } from "@/lib/inbound";
import { answer, openBills, openInvoices } from "@/lib/insights";
import { payroll } from "@/lib/people";
import { onHand } from "@/lib/stock";
import { makeTenant, signInAs } from "./helpers/fixtures";

type T = Awaited<ReturnType<typeof makeTenant>>;
let A: T, B: T;
const fd = (o: Record<string, string | number>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, String(v));
  return f;
};
const good = async (p: Promise<{ ok?: string; error?: string } | null>) => {
  // Some actions finish by opening the page of what they made.
  const r = await p.catch((e: Error) => {
    if (e.message.startsWith("REDIRECT:")) return { ok: e.message, error: undefined };
    throw e;
  });
  expect(r?.error).toBeUndefined();
  return r?.ok ?? "";
};
const bad = async (p: Promise<{ ok?: string; error?: string } | null>, why: RegExp) => expect((await p)?.error).toMatch(why);
const say = (phone: string, body: string, waId?: string) => handleInbound({ factoryId: A.factory.id, phone, body, channel: "simulator", waId });
const f = () => A.factory.id;
const WORKER = "919866000001", MILL = "919855000001", OWNER = "919000011111";

beforeAll(async () => {
  A = await makeTenant("A");
  B = await makeTenant("B");
  await db.factory.update({ where: { id: f() }, data: { gstin: "27AAPFU0939F1ZV", address: "1 Mill Road", city: "Mumbai", pincode: "400001", soSeq: 10, poSeq: 10, lotSeq: 10 } });
  await db.mill.update({ where: { id: A.mill.id }, data: { phone: MILL } });
  await signInAs(A.owner.id);
});

describe("materials", () => {
  let fabric: string, store: string;
  it("adds an item and an opening count", async () => {
    await good(a.saveItem(fd({ sku: "DNM-1", name: "Indigo denim", kind: "fabric", unit: "m", rate: 200, reorderLevel: 50, millId: A.mill.id })));
    await good(a.addStore(fd({ name: "Main store" })));
    fabric = (await db.item.findFirstOrThrow({ where: { factoryId: f(), sku: "DNM-1" } })).id;
    store = (await db.store.findFirstOrThrow({ where: { factoryId: f(), name: "Main store" } })).id;
    await good(a.countStock(fd({ itemId: fabric, storeId: store, counted: 100 })));
    expect((await onHand(f())).get(fabric)).toBe(100);
  });

  it("never lets two issues at once take more than there is", async () => {
    const r = await Promise.all([1, 2, 3].map(() => a.issueStock(fd({ itemId: fabric, lotId: A.lot.id, from: `${store}|`, qty: 60 }))));
    expect(r.filter((x) => x?.ok)).toHaveLength(1);
    expect((await onHand(f())).get(fabric)).toBe(40);
  });

  it("approving an order on WhatsApp drafts exactly the missing material, once", async () => {
    await good(a.saveStyle(fd({ name: "Denim shirt", garmentType: "shirt" })));
    const style = await db.style.findFirstOrThrow({ where: { factoryId: f(), name: "Denim shirt" } });
    await good(a.saveBomLine(style.id, fd({ itemId: fabric, qtyPer: 2, wastagePct: 0 })));
    await db.saleOrder.update({ where: { id: A.draft.id }, data: { styleId: style.id, shipDate: new Date(Date.now() + 40 * 86_400_000) } });
    const r = await say(OWNER, "approve SO-101");
    expect(r.reply).toMatch(/SO-101 approved/);
    const drafted = await db.purchaseOrder.findMany({ where: { factoryId: f(), saleOrderId: A.draft.id } });
    expect(drafted).toHaveLength(1);
    expect(drafted[0]).toMatchObject({ quantity: 160, unit: "m", status: "draft", itemId: fabric });
    await approveSaleOrder(f(), A.draft.id, { id: A.owner.id, name: "x" });
    await a.draftMissing(A.draft.id);
    expect(await db.purchaseOrder.count({ where: { factoryId: f(), saleOrderId: A.draft.id } })).toBe(1);
    expect(await db.milestone.count({ where: { saleOrderId: A.draft.id } })).toBeGreaterThan(3);
  });

  it("a supervisor cannot approve", async () => {
    await db.user.update({ where: { id: A.supervisor.id }, data: { phone: "919000033333" } });
    expect((await say("919000033333", "approve PO-102")).reply).toMatch(/Only an owner or manager/);
    await signInAs(A.supervisor.id);
    const po = await db.purchaseOrder.findFirstOrThrow({ where: { saleOrderId: A.draft.id } });
    const fm = fd({ doc: `po:${po.id}` });
    expect((await a.approveMany(fm))?.error).toBeTruthy();
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe("draft");
    await signInAs(A.owner.id);
  });

  it("receives in parts, flags an expensive bill and refuses the same bill twice", async () => {
    const po = await db.purchaseOrder.findFirstOrThrow({ where: { saleOrderId: A.draft.id } });
    await bad(a.receiveGoods(fd({ poId: po.id, received: 10 })), /draft/);
    await good(a.approveMany(fd({ doc: `po:${po.id}` })));
    const msg = await good(a.receiveGoods(fd({ poId: po.id, received: 100, rejected: 10, batch: "R1", billNumber: "b-7", rate: 220, gst: 1100 })));
    expect(msg).toMatch(/above the PO rate/);
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe("part_received");
    expect((await onHand(f())).get(fabric)).toBe(130);
    await bad(a.receiveGoods(fd({ poId: po.id, received: 70, billNumber: "B-7", rate: 200 })), /already entered/);
    await good(a.receiveGoods(fd({ poId: po.id, received: 70 })));
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe("received");
    expect((await openBills(f()))[0].balance).toBe(100 * 22000 + 110_000);
  });
});

describe("voice and email buying", () => {
  it("makes one draft per material, matched to the catalogue", async () => {
    await good(a.buyFromNote(fd({ transcript: "Order 500 m indigo denim, GSM ok as stock, and 12 cones black thread" })));
    const rows = await db.purchaseOrder.findMany({ where: { factoryId: f(), status: "draft", saleOrderId: null, id: { not: A.po.id } }, include: { item: true } });
    expect(rows.map((r) => [r.quantity, r.unit, r.item?.sku ?? null]).sort()).toEqual([[12, "cone", null], [500, "m", "DNM-1"]]);
  });
});

describe("invoices and payments", () => {
  const inv = (o: Record<string, string | number>) => a.createInvoice(fd({ saleOrderId: A.approved.id, rate: 300, gstPct: 5, hsn: "6205", placeOfSupply: "27", ...o }));
  it("numbers in an unbroken series and never bills more than was ordered", async () => {
    await expect(inv({ qty: 120 })).rejects.toThrow(/REDIRECT:\/app\/invoices/);
    await bad(inv({ qty: 100 }), /Only 80 pieces/);
    await bad(inv({ qty: 10, hsn: "62" }), /HSN/);
    await expect(inv({ qty: 80 })).rejects.toThrow(/REDIRECT/);
    const all = await db.invoice.findMany({ where: { factoryId: f() }, orderBy: { number: "asc" } });
    expect(all.map((i) => i.number.slice(-4))).toEqual(["0001", "0002"]);
    expect(all[0]).toMatchObject({ taxableMinor: 3_600_000, cgstMinor: 90_000, sgstMinor: 90_000, igstMinor: 0, totalMinor: 3_780_000 });
  });
  it("refuses overpayment, even from two people at once", async () => {
    const i = (await openInvoices(f()))[0];
    const half = Math.ceil((i.balance / 100) * 0.6);
    const r = await Promise.all([1, 2].map(() => a.recordPayment(fd({ against: `inv:${i.id}`, amount: half, mode: "upi" }))));
    expect(r.filter((x) => x?.ok)).toHaveLength(1);
    await bad(a.cancelInvoice(i.id), /cannot be cancelled/);
  });
  it("exports for the accountant, and only to owners and managers", async () => {
    const csv = await (await report(new NextRequest("http://x/api/export/report?name=gstr1"))).text();
    expect(csv.trim().split("\n")).toHaveLength(3);
    expect((await report(new NextRequest("http://x/api/export/report?name=constructor"))).status).toBe(404);
    const id = (await db.invoice.findFirstOrThrow({ where: { factoryId: f() } })).id;
    expect((await einvoice(new NextRequest(`http://x/?id=${id}`))).status).toBe(422);
    await signInAs(A.supervisor.id);
    expect((await report(new NextRequest("http://x/api/export/report?name=payroll"))).status).toBe(403);
    await bad(a.recordPayment(fd({ against: `inv:${id}`, amount: 1 })), /./);
    await signInAs(A.owner.id);
  });
  it("produces the e-invoice file once the addresses are there", async () => {
    await db.buyer.update({ where: { id: A.buyer.id }, data: { gstin: "27AAPFU0939F1ZV", address: "2 Hill Road, Mumbai", pincode: "400050" } });
    await db.invoice.updateMany({ where: { factoryId: f() }, data: { buyerGstin: "27AAPFU0939F1ZV" } });
    const id = (await db.invoice.findFirstOrThrow({ where: { factoryId: f(), number: { endsWith: "0001" } } })).id;
    const [doc] = await (await einvoice(new NextRequest(`http://x/?id=${id}`))).json();
    expect(doc.ValDtls).toEqual({ AssVal: 36000, CgstVal: 900, SgstVal: 900, IgstVal: 0, TotInvVal: 37800 });
    expect(doc.BuyerDtls).toMatchObject({ Loc: "Mumbai", Pin: 400050, Stcd: "27" });
  });
});

describe("workers on WhatsApp", () => {
  let id: string;
  it("marks attendance once a day, in Hindi or English", async () => {
    await good(a.saveWorker(fd({ name: "Lakshmi", phone: "98660 00001", language: "hi", skill: "stitching", wageType: "piece", wage: 12 })));
    id = (await db.worker.findFirstOrThrow({ where: { factoryId: f(), name: "Lakshmi" } })).id;
    await say(WORKER, "हाज़िर");
    await say(WORKER, "hazir");
    expect(await db.attendance.findMany({ where: { workerId: id } })).toMatchObject([{ day: indiaDay(), status: "present", source: "whatsapp" }]);
  });
  it("counts pieces, cannot run ahead of the stage before, and pays for them", async () => {
    await say(WORKER, "lot 101 silai 40 piece");
    expect((await db.lot.findUniqueOrThrow({ where: { id: A.lot.id } })).stitched).toBe(0);
    await db.lot.update({ where: { id: A.lot.id }, data: { cut: 200 } });
    await say(WORKER, "लॉट 101 सिलाई चालीस पीस", "wamid.1");
    const again = await say(WORKER, "लॉट 101 सिलाई चालीस पीस", "wamid.1");
    expect(again).toMatchObject({ duplicate: true });
    expect((await db.lot.findUniqueOrThrow({ where: { id: A.lot.id } })).stitched).toBe(40);
    const [p] = await payroll(f(), indiaDay().slice(0, 7), id);
    expect(p.pay).toMatchObject({ pieces: 40, base: 48_000 });
    expect((await say(WORKER, "mera pagar")).reply).toMatch(/480/);
  });
  it("closes a task, but not when a material runs out", async () => {
    await good(a.addTask(fd({ workerId: id, title: "Collars" })));
    await say(WORKER, "dhaga khatam ho gaya");
    expect(await db.task.count({ where: { workerId: id, status: "open" } })).toBe(1);
    await say(WORKER, "TASK-101 ho gaya");
    expect(await db.task.count({ where: { workerId: id, status: "done" } })).toBe(1);
  });
  it("cannot approve or see money", async () => {
    const r = await say(WORKER, "approve PO-101");
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: A.po.id } })).status).toBe("draft");
    expect(r.reply).not.toMatch(/₹/);
  });
});

describe("mills", () => {
  it("answer on WhatsApp and on their private page, only for their own sent orders", async () => {
    await db.purchaseOrder.update({ where: { id: A.po.id }, data: { status: "sent", sentAt: new Date() } });
    await say(MILL, "PO-101 confirm, 5 Jan");
    expect(await db.purchaseOrder.findUniqueOrThrow({ where: { id: A.po.id } })).toMatchObject({ millStatus: "confirmed", status: "sent" });
    await good(a.setPortal(A.mill.id, true));
    const { portalToken } = await db.mill.findUniqueOrThrow({ where: { id: A.mill.id } });
    await good(supplierUpdate(portalToken!, fd({ poId: A.po.id, status: "dispatched" })));
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: A.po.id } })).millStatus).toBe("dispatched");
    await bad(supplierUpdate(portalToken!, fd({ poId: B.po.id, status: "dispatched" })), /closed/);
    await good(a.setPortal(A.mill.id, false));
    await bad(supplierUpdate(portalToken!, fd({ poId: A.po.id, status: "confirmed" })), /no longer works/);
  });
});

describe("planning, quality and dispatch", () => {
  it("splits one stage over two lines and covers every piece", async () => {
    for (const [name, stage, cap] of [["Table", "cutting", 500], ["L1", "stitching", 60], ["L2", "stitching", 30], ["Fin", "finishing", 200], ["Pack", "packing", 200]] as const) await good(a.saveCentre(fd({ name, stage, capacityPerDay: cap })));
    await good(a.planProduction());
    await good(a.planProduction());
    const cards = await db.jobCard.findMany({ where: { lotId: A.lot.id, stage: "stitching" } });
    expect(cards.length).toBeGreaterThanOrEqual(2);
    expect(cards.reduce((n, c) => n + c.qty - c.done, 0)).toBe(160);
  });
  it("holds a bad lot, blocks dispatch, and needs a reason to release", async () => {
    await good(a.addCheck(fd({ lotId: A.lot.id, stage: "stitching", checked: 50, rejected: 10, defects: "stain" })));
    await db.lot.update({ where: { id: A.lot.id }, data: { stitched: 200, finished: 200, packed: 200, stage: "packed" } });
    await bad(a.dispatchWithTransport(fd({ lotId: A.lot.id })), /hold/i);
    await bad(a.releaseLot(A.lot.id, fd({ why: "" })), /./);
    await good(a.releaseLot(A.lot.id, fd({ why: "Washed and rechecked" })));
    await good(a.dispatchWithTransport(fd({ lotId: A.lot.id, cartons: 4, carrier: "VRL" })));
    await bad(a.dispatchWithTransport(fd({ lotId: A.lot.id })), /./);
    expect(await db.shipment.findMany({ where: { factoryId: f() } })).toMatchObject([{ qty: 200, cartons: 4 }]);
  });
  it("tracks job work and never takes back more than was sent", async () => {
    await good(a.sendJobWork(fd({ vendor: "Star Embroidery", process: "Embroidery", description: "Fronts", qtySent: 100, value: 5000 })));
    const j = await db.jobWork.findFirstOrThrow({ where: { factoryId: f() } });
    await good(a.receiveJobWork(j.id, fd({ back: 60 })));
    await bad(a.receiveJobWork(j.id, fd({ back: 50 })), /./);
    await good(a.receiveJobWork(j.id, fd({ back: 38, loss: 2 })));
    expect((await db.jobWork.findUniqueOrThrow({ where: { id: j.id } })).closedAt).toBeTruthy();
  });
});

describe("agents and questions", () => {
  it("suggest without acting, and do not repeat themselves", async () => {
    const pos = await db.purchaseOrder.count({ where: { factoryId: f() } });
    await runAgents(f());
    const n = await db.proposal.count({ where: { factoryId: f(), status: "open" } });
    await runAgents(f());
    expect(await db.proposal.count({ where: { factoryId: f(), status: "open" } })).toBe(n);
    expect(await db.purchaseOrder.count({ where: { factoryId: f() } })).toBe(pos);
    expect((await agentsCron(new NextRequest("http://x/api/cron/agents"))).status).toBe(401);
  });
  it("will not act on a suggestion that is out of date", async () => {
    const it2 = await db.item.create({ data: { factoryId: f(), sku: "BTN-9", name: "Button", kind: "trim", unit: "pcs", reorderLevel: 100 } });
    await runAgents(f());
    const p = await db.proposal.findFirstOrThrow({ where: { factoryId: f(), dedupe: `demand:${it2.id}` } });
    const po = await db.purchaseOrder.create({ data: { factoryId: f(), number: "PO-900", itemId: it2.id, fabric: "Button", quantity: 200, unit: "pcs", status: "sent" } });
    await bad(a.decide(p.id, true), /dealt with/);
    expect(await db.purchaseOrder.count({ where: { itemId: it2.id } })).toBe(1);
    await db.purchaseOrder.delete({ where: { id: po.id } });
    await runAgents(f());
    await good(a.decide((await db.proposal.findFirstOrThrow({ where: { factoryId: f(), dedupe: `demand:${it2.id}` } })).id, true));
    expect(await db.purchaseOrder.findFirstOrThrow({ where: { itemId: it2.id } })).toMatchObject({ status: "draft", quantity: 200 });
  });
  it("keeps money answers from supervisors", async () => {
    expect((await answer(f(), "pending payments", true)).rows.length).toBeGreaterThan(0);
    expect((await answer(f(), "pending payments", false)).rows).toHaveLength(0);
  });
});

describe("another factory", () => {
  it("cannot read or change any of it", async () => {
    const [item, inv, bill, worker, task, store, centre, jw, ship, style] = await Promise.all([
      db.item.findFirstOrThrow({ where: { factoryId: f(), sku: "DNM-1" } }), db.invoice.findFirstOrThrow({ where: { factoryId: f() } }), db.supplierBill.findFirstOrThrow({ where: { factoryId: f() } }), db.worker.findFirstOrThrow({ where: { factoryId: f() } }),
      db.task.findFirstOrThrow({ where: { factoryId: f() } }), db.store.findFirstOrThrow({ where: { factoryId: f() } }), db.workCenter.findFirstOrThrow({ where: { factoryId: f() } }), db.jobWork.findFirstOrThrow({ where: { factoryId: f() } }), db.shipment.findFirstOrThrow({ where: { factoryId: f() } }), db.style.findFirstOrThrow({ where: { factoryId: f() } }),
    ]);
    const before = JSON.stringify(await Promise.all([db.item.findMany({ where: { factoryId: f() } }), db.stockMove.count({ where: { factoryId: f() } }), db.payment.count({ where: { factoryId: f() } }), db.worker.findMany({ where: { factoryId: f() } }), db.wageEntry.count(), db.downtime.count(), db.mill.findMany({ where: { factoryId: f() } }), db.bomLine.count()]));
    await signInAs(B.owner.id);
    const tries = [
      a.saveItem(fd({ id: item.id, sku: "X", name: "X", kind: "fabric", unit: "m" })), a.countStock(fd({ itemId: item.id, storeId: store.id, counted: 1 })), a.issueStock(fd({ itemId: item.id, lotId: B.lot.id, from: `${store.id}|`, qty: 1 })),
      a.saveBomLine(style.id, fd({ itemId: item.id, qtyPer: 1 })), a.receiveGoods(fd({ poId: A.po.id, received: 1 })), a.createInvoice(fd({ saleOrderId: A.approved.id, qty: 1, rate: 1, gstPct: 5, hsn: "6205", placeOfSupply: "27" })),
      a.cancelInvoice(inv.id), a.recordPayment(fd({ against: `inv:${inv.id}`, amount: 1 })), a.recordPayment(fd({ against: `bill:${bill.id}`, amount: 1 })), a.clearBillFlag(bill.id), a.saveWorker(fd({ id: worker.id, name: "X" })), a.finishTask(task.id),
      a.addWageEntry(fd({ workerId: worker.id, kind: "paid", amount: 1, month: "2026-12" })), a.addDowntime(fd({ workCenterId: centre.id, reason: "x", minutes: 1 })), a.addCheck(fd({ lotId: A.lot.id, stage: "final", checked: 1 })), a.receiveJobWork(jw.id, fd({ back: 1 })), a.markDelivered(ship.id), a.setPortal(A.mill.id, true), a.approveMany(fd({ doc: `po:${A.po.id}` })),
    ];
    for (const [i, r] of (await Promise.all(tries)).entries()) expect(r?.error, `attempt ${i}`).toBeTruthy();
    expect((await einvoice(new NextRequest(`http://x/?id=${inv.id}`))).status).not.toBe(200);
    expect(JSON.stringify(await Promise.all([db.item.findMany({ where: { factoryId: f() } }), db.stockMove.count({ where: { factoryId: f() } }), db.payment.count({ where: { factoryId: f() } }), db.worker.findMany({ where: { factoryId: f() } }), db.wageEntry.count(), db.downtime.count(), db.mill.findMany({ where: { factoryId: f() } }), db.bomLine.count()]))).toBe(before);
  });
  it("cannot use a module that is switched off", async () => {
    await signInAs(A.owner.id);
    await good(a.saveModules(fd({ on_materials: 1 })));
    await bad(a.addExpense(fd({ amount: 5 })), /./);
    expect((await report(new NextRequest("http://x/?name=gstr1"))).status).toBe(404);
  });
});

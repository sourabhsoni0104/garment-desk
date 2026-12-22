/**
 * Demo data: one factory with buyers, mills, orders, a mill PO and lots.
 * Run with `npm run db:seed`. Safe to re-run: it replaces the demo factory only.
 *
 * Demo logins (change or delete before going live):
 *   owner@demo.test       / demo-factory-passphrase-2026   (owner)
 *   supervisor@demo.test  / demo-factory-passphrase-2026   (supervisor, WhatsApp 919800000002)
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { financialYear, gstinCheckChar, indiaDay, splitGst } from "../src/lib/gst";

const db = new PrismaClient();
/** Made-up GSTINs with a correct check character. */
const gstin = (first14: string) => first14 + gstinCheckChar(first14);
const day = (n: number) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + n));

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "1") {
    throw new Error("Refusing to seed demo users into a production database.");
  }
  const existing = await db.user.findUnique({ where: { email: "owner@demo.test" } });
  if (existing) await db.factory.delete({ where: { id: existing.factoryId } });

  const hash = await bcrypt.hash("demo-factory-passphrase-2026", 12);
  const f = await db.factory.create({
    data: {
      name: "Shakti Apparels (demo)",
      city: "Tiruppur",
      gstin: gstin("33ABCDE1234F1Z"),
      address: "14 Avinashi Road",
      pincode: "641602",
      soSeq: 3,
      poSeq: 1,
      lotSeq: 2,
      users: {
        create: [
          { name: "Asha Kumar", email: "owner@demo.test", role: "owner", phone: "919800000001", passwordHash: hash },
          { name: "Ravi (Floor)", email: "supervisor@demo.test", role: "supervisor", phone: "919800000002", passwordHash: hash },
        ],
      },
    },
  });

  const [urban, coast] = await Promise.all([
    db.buyer.create({ data: { factoryId: f.id, name: "Urban Threads", phone: "919811111111", email: "buying@urbanthreads.test", gstin: gstin("27AAACU1234D1Z"), address: "8 Linking Road, Mumbai", pincode: "400050" } }),
    db.buyer.create({ data: { factoryId: f.id, name: "Coastline Retail", phone: "919822222222" } }),
  ]);
  const [arvind] = await Promise.all([
    db.mill.create({ data: { factoryId: f.id, name: "Arvind Mills", fabrics: "denim, chambray, oxford", defaultRateMinor: 21000, phone: "919833333333" } }),
    db.mill.create({ data: { factoryId: f.id, name: "KPR Knits", fabrics: "jersey, pique, fleece, french terry", defaultRateMinor: 42000, phone: "919844444444" } }),
  ]);

  const so1 = await db.saleOrder.create({
    data: {
      factoryId: f.id, number: "SO-101", buyerId: urban.id, buyerName: urban.name, styleName: "Indigo denim shirt", garmentType: "shirt",
      fabric: "Denim", color: "Indigo", quantity: 480, sizes: JSON.stringify([{ size: "S", qty: 80 }, { size: "M", qty: 160 }, { size: "L", qty: 160 }, { size: "XL", qty: 80 }]),
      shipDate: day(20), unitPriceMinor: 38500, status: "in_production", source: "whatsapp", approvedAt: day(-6),
      rawInput: "Need 480 pcs indigo denim shirts S-80 M-160 L-160 XL-80, rate 385, ship in 3 weeks",
    },
  });
  const so2 = await db.saleOrder.create({
    data: {
      factoryId: f.id, number: "SO-102", buyerId: coast.id, buyerName: coast.name, styleName: "Black crew t-shirt", garmentType: "t-shirt",
      fabric: "Jersey", color: "Black", quantity: 1200, sizes: JSON.stringify([{ size: "M", qty: 400 }, { size: "L", qty: 500 }, { size: "XL", qty: 300 }]),
      shipDate: day(8), unitPriceMinor: 16500, status: "in_production", source: "paste", approvedAt: day(-15),
    },
  });
  await db.saleOrder.create({
    data: {
      factoryId: f.id, number: "SO-103", buyerId: urban.id, buyerName: urban.name, styleName: "Olive chino trouser", garmentType: "trouser",
      fabric: "Twill", color: "Olive", quantity: 600, sizes: "[]", shipDate: day(28), unitPriceMinor: 52000, status: "draft", source: "whatsapp",
      rawInput: "Also olive chinos 600 pcs, 520 rate, end of next month", aiNotes: "Drafted with offline rules. Check: size breakdown", aiConfidence: 0.64,
    },
  });

  await db.purchaseOrder.create({
    data: {
      factoryId: f.id, number: "PO-101", millId: arvind.id, millName: arvind.name, saleOrderId: so1.id, fabric: "Denim", color: "Indigo",
      quantity: 807, unit: "m", rateMinor: 21000, needBy: day(-1), status: "received", source: "loom", approvedAt: day(-6),
      aiNotes: "Drafted by Loom (Claude). 480 pcs × 1.6 m/pc + 5% wastage = 807 m.",
    },
  });

  const lot1 = await db.lot.create({ data: { factoryId: f.id, number: "LOT-101", saleOrderId: so1.id, targetQty: 480, cut: 480, stitched: 220, stage: "stitching" } });
  await db.lot.create({ data: { factoryId: f.id, number: "LOT-102", saleOrderId: so2.id, targetQty: 1200, cut: 1200, stitched: 1200, finished: 900, packed: 300, stage: "finishing" } });
  await db.productionLog.create({ data: { lotId: lot1.id, stage: "stitching", qty: 220, byName: "Ravi (Floor)", source: "whatsapp", note: "LOT-101 stitching 220 done" } });

  // ---- Factory OS demo: catalogue, bill of materials, stock, people, planning, money
  const mills = await db.mill.findMany({ where: { factoryId: f.id } });
  const mill = (n: string) => mills.find((m) => m.name.startsWith(n))!.id;
  const trims = await db.mill.create({ data: { factoryId: f.id, name: "Vardhman Threads", fabrics: "thread, trim, packing", phone: "919855555555", leadTimeDays: 5 } });
  const item = (sku: string, name: string, kind: string, unit: string, rateMinor: number, reorderLevel: number, millId: string, color?: string) => db.item.create({ data: { factoryId: f.id, sku, name, kind, unit, rateMinor, reorderLevel, millId, color } });
  const denim = await item("FAB-DENIM-INDIGO-M", "Indigo denim 10oz", "fabric", "m", 21000, 200, mill("Arvind"), "Indigo");
  const jersey = await item("FAB-JERSEY-BLACK-KG", "Black jersey 180 GSM", "fabric", "kg", 42000, 50, mill("KPR"), "Black");
  const threadItem = await item("THR-INDIGO", "Indigo sewing thread 5000 m", "thread", "cone", 14000, 10, trims.id, "Indigo");
  const button = await item("BTN-18L", "Shirt button 18L", "trim", "pcs", 45, 2000, trims.id);
  const poly = await item("PKG-POLY", "Polybag", "packing", "pcs", 120, 1000, trims.id);
  const shirt = await db.style.create({
    data: { factoryId: f.id, code: "ST-101", name: "Indigo denim shirt", garmentType: "shirt", hsn: "6205", labourMinor: 6500, overheadMinor: 1800, techPack: "10oz denim, enzyme wash. Two chest pockets with flap. 11 buttons, 18L.",
      bom: { create: [{ itemId: denim.id, qtyPer: 1.6, wastagePct: 5 }, { itemId: threadItem.id, qtyPer: 0.026, wastagePct: 3 }, { itemId: button.id, qtyPer: 11, wastagePct: 2 }, { itemId: poly.id, qtyPer: 1, wastagePct: 2 }] } },
  });
  const tee = await db.style.create({
    data: { factoryId: f.id, code: "ST-102", name: "Black crew t-shirt", garmentType: "t-shirt", hsn: "6109", labourMinor: 2800, overheadMinor: 900, bom: { create: [{ itemId: jersey.id, qtyPer: 0.22, wastagePct: 5 }, { itemId: poly.id, qtyPer: 1, wastagePct: 2 }] } },
  });
  await db.counter.create({ data: { factoryId: f.id, kind: "ST", seq: 2 } });
  await db.saleOrder.update({ where: { id: so1.id }, data: { styleId: shirt.id } });
  await db.saleOrder.update({ where: { id: so2.id }, data: { styleId: tee.id } });

  const store = await db.store.create({ data: { factoryId: f.id, name: "Main store", plant: "Unit 1" } });
  const fg = await db.store.create({ data: { factoryId: f.id, name: "Finished goods", plant: "Unit 1" } });
  const po1 = await db.purchaseOrder.findFirstOrThrow({ where: { factoryId: f.id, number: "PO-101" } });
  await db.purchaseOrder.update({ where: { id: po1.id }, data: { itemId: denim.id, sentAt: day(-6), receivedAt: day(-2) } });
  const grn = await db.goodsReceipt.create({ data: { factoryId: f.id, number: "GRN-101", poId: po1.id, itemId: denim.id, received: 820, rejected: 12, batch: "AR-7741", shade: "A", shrinkagePct: 2.1, qcNote: "12 m with slubs returned", byName: "Ravi (Floor)", createdAt: day(-2) } });
  await db.counter.create({ data: { factoryId: f.id, kind: "GRN", seq: 1 } });
  const move = (itemId: string, qty: number, kind: string, rateMinor: number, extra: object = {}) => db.stockMove.create({ data: { factoryId: f.id, itemId, storeId: store.id, qty, kind, rateMinor, byName: "Ravi (Floor)", ...extra } });
  await move(denim.id, 808, "receipt", 21000, { batch: "AR-7741", receiptId: grn.id });
  await move(denim.id, -790, "issue", 21000, { batch: "AR-7741", lotId: lot1.id });
  await move(threadItem.id, 9, "adjust", 14000);
  await move(button.id, 3200, "adjust", 45);
  await move(poly.id, 900, "adjust", 120);
  await db.supplierBill.create({ data: { factoryId: f.id, number: "AM/2291", millId: arvind.id, supplier: arvind.name, poId: po1.id, billDate: day(-2), dueDate: day(28), qty: 820, rateMinor: 21400, taxableMinor: 820 * 21400, gstMinor: Math.round(820 * 21400 * 0.05), flag: "Rate ₹214.00 is above the PO rate ₹210.00" } });

  const lot2 = await db.lot.findFirstOrThrow({ where: { factoryId: f.id, number: "LOT-102" } });
  await move(jersey.id, 290, "adjust", 42000, { batch: "KPR-118" });
  await move(jersey.id, -277, "issue", 42000, { batch: "KPR-118", lotId: lot2.id });
  const fgTee = await db.item.create({ data: { factoryId: f.id, sku: "FG-ST-102", name: "Black crew t-shirt", kind: "finished", unit: "pcs", color: "Black" } });
  await db.stockMove.create({ data: { factoryId: f.id, itemId: fgTee.id, storeId: fg.id, qty: 300, kind: "output", batch: "LOT-102", lotId: lot2.id, byName: "Ravi (Floor)" } });

  const people: [string, string, string, string, number, string][] = [
    ["Lakshmi Devi", "stitching", "piece", "919866000001", 1200, "hi"], ["Mohan Ram", "cutting", "daily", "919866000002", 65000, "hi"],
    ["Selvi K", "finishing", "daily", "919866000003", 52000, "en"], ["Imran Ali", "packing", "monthly", "919866000004", 1450000, "hi"],
  ];
  for (const [name, skill, wageType, phone, wageMinor, language] of people) {
    const w = await db.worker.create({ data: { factoryId: f.id, name, skill, wageType, phone, wageMinor, language } });
    for (let i = 1; i <= 5; i++) await db.attendance.create({ data: { factoryId: f.id, workerId: w.id, day: indiaDay(day(-i)), status: i === 3 && skill === "finishing" ? "half" : "present", source: "whatsapp" } });
    if (skill === "stitching") {
      await db.task.create({ data: { factoryId: f.id, number: "TASK-101", title: "Attach collars, sizes M and L", workerId: w.id, lotId: lot1.id, dueAt: day(1) } });
      await db.productionLog.updateMany({ where: { lotId: lot1.id }, data: { workerId: w.id } });
    }
  }
  await db.counter.create({ data: { factoryId: f.id, kind: "TASK", seq: 1 } });

  for (const [name, stage, capacityPerDay] of [["Cutting table", "cutting", 600], ["Line 1", "stitching", 180], ["Line 2", "stitching", 140], ["Finishing", "finishing", 300], ["Packing bench", "packing", 400]] as const) {
    await db.workCenter.create({ data: { factoryId: f.id, name, stage, capacityPerDay, plant: "Unit 1" } });
  }
  const line = await db.workCenter.findFirstOrThrow({ where: { factoryId: f.id, name: "Line 2" } });
  await db.downtime.create({ data: { factoryId: f.id, workCenterId: line.id, reason: "Machine breakdown", minutes: 45, day: indiaDay(), byName: "Ravi (Floor)" } });
  await db.qcCheck.create({ data: { factoryId: f.id, lotId: lot1.id, stage: "stitching", checked: 60, rejected: 1, rework: 3, defects: '["Skipped stitch","Loose thread"]', result: "pass", byName: "Ravi (Floor)" } });

  const invoiceDate = day(-40);
  const fy = financialYear(invoiceDate);
  const taxableMinor = 300 * 36000;
  const inv = await db.invoice.create({ data: { factoryId: f.id, number: `INV/${fy}/0001`, buyerName: urban.name, buyerGstin: urban.gstin, buyerAddress: urban.address, placeOfSupply: "27", invoiceDate, dueDate: day(-10), description: "Indigo denim shirt, earlier order", hsn: "6205", qty: 300, rateMinor: 36000, taxableMinor, gstPct: 5, ...splitGst(taxableMinor, 5, "33", "27") } });
  await db.counter.create({ data: { factoryId: f.id, kind: `INV/${fy}`, seq: 1 } });
  await db.payment.create({ data: { factoryId: f.id, direction: "in", invoiceId: inv.id, amountMinor: 5000000, mode: "bank", paidAt: day(-12) } });
  await db.expense.create({ data: { factoryId: f.id, category: "Power", note: "Diesel for generator", amountMinor: 480000, spentAt: day(-1), byName: "Ravi (Floor)", source: "whatsapp" } });

  await db.event.createMany({
    data: [
      { factoryId: f.id, actor: "Asha Kumar", action: "so.approved", detail: "SO-101" },
      { factoryId: f.id, actor: "Ravi (Floor)", action: "lot.update", detail: "LOT-101 stitching +220" },
      { factoryId: f.id, actor: "Urban Threads", action: "so.drafted", detail: "SO-103 from WhatsApp" },
    ],
  });
  console.log("Seeded demo factory. Login: owner@demo.test / demo-factory-passphrase-2026");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());

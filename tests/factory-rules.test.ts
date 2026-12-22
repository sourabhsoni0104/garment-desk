/** Factory OS arithmetic and message reading: no database. */
import { describe, expect, it } from "vitest";
import { cell } from "@/lib/csv";
import { amountInWords, financialYear, gstinCheckChar, indiaDay, splitGst, validGstin } from "@/lib/gst";
import { aqlPlan, balance, costPerPiece, explode, matchItem, monthlyPay, orderCalendar, planMaterials, supplierScore, workdays } from "@/lib/planning";
import * as rules from "@/lib/rules";

const M = (o: Record<string, number>) => new Map(Object.entries(o));

describe("GST", () => {
  it("checks the GSTIN check character against a published example", () => {
    expect(gstinCheckChar("27AAPFU0939F1Z")).toBe("V");
    expect(validGstin("27AAPFU0939F1ZV")).toBe(true);
    expect(validGstin("27AAPFU0939F1ZW")).toBe(false);
    expect(validGstin("99AAPFU0939F1ZV")).toBe(false);
  });
  it("splits tax by state and keeps CGST and SGST equal", () => {
    expect(splitGst(100_000, 5, "33", "27")).toEqual({ cgstMinor: 0, sgstMinor: 0, igstMinor: 5000, totalMinor: 105_000 });
    const s = splitGst(33_333, 5, "33", "33");
    expect(s.cgstMinor).toBe(s.sgstMinor);
    expect(s.totalMinor).toBe(33_333 + 2 * s.cgstMinor);
  });
  it("uses the April to March year and the India-time date", () => {
    expect(financialYear(new Date("2027-03-31T12:00:00Z"))).toBe("26-27");
    expect(financialYear(new Date("2027-03-31T19:00:00Z"))).toBe("27-28"); // already 1 April in India
    expect(indiaDay(new Date("2026-12-22T19:00:00Z"))).toBe("2026-12-23");
  });
  it("writes amounts in words", () => {
    expect(amountInWords(125_050)).toBe("Rupees One Thousand Two Hundred Fifty and Fifty Paise Only");
    expect(amountInWords(1_23_45_678_00)).toBe("Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only");
  });
});

describe("materials", () => {
  it("adds wastage", () => expect(explode(480, [{ itemId: "f", qtyPer: 1.6, wastagePct: 5 }]).get("f")).toBe(806.4));
  it("never promises the same stock twice and counts what was already issued", () => {
    const p = planMaterials(
      [
        { id: "early", need: M({ f: 100 }), issued: M({ f: 30 }), ownIncoming: M({}) },
        { id: "late", need: M({ f: 100 }), issued: M({}), ownIncoming: M({ f: 40 }) },
      ],
      M({ f: 80 }), M({ f: 20 }),
    );
    expect(p[0].lines[0]).toMatchObject({ fromStock: 70, short: 0 });
    expect(p[1].lines[0]).toMatchObject({ fromStock: 10, fromIncoming: 60, short: 30 });
  });
  it("reports missing rates instead of hiding them in the cost", () => {
    const c = costPerPiece([{ itemId: "a", qtyPer: 2, wastagePct: 10, rateMinor: 1000 }, { itemId: "b", qtyPer: 1, wastagePct: 0, rateMinor: null }], 500, 100, 10);
    expect(c).toEqual({ material: 2200, cost: 2800, price: 3080, missingRates: 1 });
  });
  it("matches spoken names to the catalogue and leaves strangers alone", () => {
    const items = [{ sku: "DNM-12", name: "Indigo denim 12oz", color: "Indigo" }, { sku: "ZIP-5", name: "Zip number 5", color: null }];
    expect(matchItem("indigo denim", items)?.item.sku).toBe("DNM-12");
    expect(matchItem("zipper number 5", items)?.item.sku).toBe("ZIP-5");
    expect(matchItem("GSM ok as stock", items)).toBeNull();
  });
});

describe("planning", () => {
  it("splits work so lines finish together and skips Sundays", () => {
    // 2026-12-26 is a Saturday.
    const r = balance(600, [{ id: "fast", capacityPerDay: 200, freeFrom: "2026-12-26" }, { id: "slow", capacityPerDay: 100, freeFrom: "2026-12-26" }], "2026-12-26");
    expect(r.reduce((a, x) => a + x.qty, 0)).toBe(600);
    expect(r.map((x) => x.endDay)).toEqual(["2026-12-28", "2026-12-28"]);
    expect(balance(10, [], "2026-12-26")).toEqual([]);
  });
  it("counts back from the ship date but never plans in the past", () => {
    const c = orderCalendar("2027-01-05", "2026-12-23");
    expect(c.at(-1)).toEqual({ name: "Dispatch", day: "2027-01-05" });
    expect(c.every((s) => s.day >= "2026-12-23")).toBe(true);
  });
  it("follows the AQL 2.5 table", () => {
    expect(aqlPlan(500)).toEqual({ sample: 50, accept: 3 });
    expect(aqlPlan(501)).toEqual({ sample: 80, accept: 5 });
    expect(aqlPlan(3)).toEqual({ sample: 3, accept: 0 });
  });
});

describe("pay", () => {
  const days = (n: number, status = "present", overtimeHours = 0) => Array.from({ length: n }, () => ({ status, overtimeHours }));
  it("pays by the day with half days and double overtime", () => {
    const p = monthlyPay({ wageType: "daily", wageMinor: 80_000, attendance: [...days(10), ...days(1, "half"), ...days(2, "absent"), { status: "present", overtimeHours: 2 }], pieces: 0, entries: [{ kind: "advance", amountMinor: 50_000 }, { kind: "paid", amountMinor: 100_000 }], workingDays: 26 });
    expect(p.days).toBe(11.5);
    expect(p.base).toBe(920_000);
    expect(p.overtime).toBe(40_000);
    expect(p.due).toBe(960_000 - 150_000);
  });
  it("pays by the piece and caps a monthly salary", () => {
    expect(monthlyPay({ wageType: "piece", wageMinor: 1200, attendance: days(3), pieces: 220, entries: [], workingDays: 26 }).gross).toBe(264_000);
    expect(monthlyPay({ wageType: "monthly", wageMinor: 1_300_000, attendance: days(27), pieces: 0, entries: [], workingDays: 26 }).gross).toBe(1_300_000);
  });
  it("counts working days", () => expect(workdays("2026-12-01", "2026-12-31")).toHaveLength(27));
});

describe("supplier score", () => {
  it("is unknown until something is delivered, then falls with lateness and rejects", () => {
    const base = { deliveries: 4, late: 0, received: 100, rejected: 0, overRate: 0, bills: 2 };
    expect(supplierScore({ ...base, deliveries: 0 })).toBeNull();
    expect(supplierScore(base)).toBe(100);
    expect(supplierScore({ ...base, late: 4, rejected: 20, overRate: 2 })).toBe(0);
  });
});

describe("worker messages", () => {
  it.each([
    ["Present", { kind: "in" }], ["hazir hu", { kind: "in" }], ["आ गया", { kind: "in" }], ["मैं हाज़िर हूं", { kind: "in" }],
    ["ghar ja raha hu", { kind: "out" }], ["aaj chutti chahiye", { kind: "leave" }], ["aaj nahi aa paunga", { kind: "leave" }],
    ["mera kaam batao", { kind: "tasks" }], ["mera pagar kitna hua", { kind: "pay" }], ["मेरा पगार", { kind: "pay" }],
    ["TASK-104 ho gaya", { kind: "done", task: "TASK-104" }], ["टास्क 104 हो गया", { kind: "done", task: "TASK-104" }],
    ["lot 101 silai 40 piece", { kind: "count", lot: "LOT-101", stage: "stitching", qty: 40 }],
    ["लॉट १०१ सिलाई चालीस पीस हो गया", { kind: "count", lot: "LOT-101", stage: "stitching", qty: 40 }],
    ["लॉट 101 पैकिंग दो सौ पीस", { kind: "count", lot: "LOT-101", stage: "packing", qty: 200 }],
    ["machine kharab hai", { kind: "other" }], ["I am in trouble with the machine", { kind: "other" }], ["in", { kind: "in" }], ["check out", { kind: "out" }],
    ["dhaga khatam ho gaya", { kind: "other" }], ["thread is out", { kind: "other" }], ["done", { kind: "done", task: null }], ["TASK-104 nahi hua", { kind: "tasks" }],
  ])("%s", (text, want) => expect(rules.parseWorker(text)).toMatchObject(want));
});

describe("mill replies", () => {
  const now = new Date("2026-12-23T06:00:00Z");
  it.each([
    ["PO-101 confirm, 5 Jan", { status: "confirmed", po: "PO-101", date: "2027-01-05" }],
    ["po 101 not possible, no stock", { status: "rejected", po: "PO-101" }],
    ["PO-101 dispatched today", { status: "dispatched", po: "PO-101" }],
    ["PO-101 bhej diya", { status: "dispatched" }],
    ["Who is this?", { status: null }],
  ])("%s", (text, want) => expect(rules.parseMill(text, now)).toMatchObject(want));
});

describe("buying notes", () => {
  it("keeps remarks out of the item list", () => {
    expect(rules.parseBuyLines("Order 500 m indigo denim, GSM ok as stock, need by 2026-08-28")).toEqual([{ text: "indigo denim", quantity: 500, unit: "m", rate: null, gsm: null }]);
  });
  it("splits several materials and reads rates", () => {
    const l = rules.parseBuyLines("200 meters cotton rate 90, 1000 pieces zipper number 5 for the new style and 12 cones black thread");
    expect(l.map((x) => [x.quantity, x.unit, x.text, x.rate])).toEqual([[200, "m", "cotton", 90], [1000, "pcs", "zipper number 5", null], [12, "cone", "black thread", null]]);
  });
  it("reads Hindi", () => expect(rules.parseBuyLines("200 मीटर कॉटन चाहिए, 15 तारीख तक")[0]).toMatchObject({ quantity: 200, unit: "m", text: "cotton" }));
  it("understands relative dates", () => {
    const wed = new Date("2026-12-23T06:00:00Z");
    expect(rules.parseWhen("by next Friday", wed)).toBe("2026-12-25");
    expect(rules.parseWhen("15 तारीख तक", wed)).toBe("2027-01-15");
    expect(rules.parseWhen("need by 2026-08-28", wed)).toBe("2026-08-28");
  });
});

describe("questions", () => {
  it.each([
    ["which orders are late?", "late_orders"], ["aaj ki sales", "sales"], ["आज की बिक्री", "sales"], ["pending payments", "receivables"], ["production status", "production"],
    ["low stock", "low_stock"], ["how much denim do we have left", "stock_item"], ["who is absent today", "attendance"], ["what needs approval", "approvals"], ["write me a poem", "unknown"],
  ])("%s", (q, want) => expect(rules.classifyQuestion(q)).toBe(want));
});

describe("CSV", () => {
  it("disarms formulas in text but keeps negative numbers", () => {
    expect(cell("=1+1")).toBe("'=1+1");
    expect(cell(-5)).toBe("-5");
  });
});

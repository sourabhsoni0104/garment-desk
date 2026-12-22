/**
 * Offline rules: deterministic fallbacks used when no AI key is configured
 * or the AI call fails. They are intentionally conservative and always
 * produce a draft that a person must review.
 */
import type { InboundIntent, MillPODraft, RiskInput, RiskReview, SaleOrderDraft } from "./loom";

const GARMENTS: [RegExp, string][] = [
  [/\b(t-?shirts?|tees?|polos?)\b/i, "t-shirt"],
  [/\bhood(ie|ies|y)\b|sweatshirts?/i, "hoodie"],
  [/\bshirts?\b/i, "shirt"],
  [/\bjeans\b|\bdenim pants?\b/i, "jeans"],
  [/\b(trousers?|pants|chinos?)\b/i, "trouser"],
  [/\bkurt(a|i|as|is)\b/i, "kurta"],
  [/\bdress(es)?\b|\bgowns?\b/i, "dress"],
  [/\bjackets?\b|\bblazers?\b/i, "jacket"],
  [/\bshorts\b/i, "shorts"],
  [/\bskirts?\b/i, "skirt"],
  [/\b(leggings?|joggers?|track ?pants?)\b/i, "joggers"],
];

/** Consumption per piece: [amount, unit]. Woven in metres, knits in kg. */
export const CONSUMPTION: Record<string, [number, "m" | "kg"]> = {
  shirt: [1.6, "m"],
  "t-shirt": [0.22, "kg"],
  hoodie: [0.6, "kg"],
  joggers: [0.4, "kg"],
  jeans: [1.4, "m"],
  trouser: [1.3, "m"],
  kurta: [2.4, "m"],
  dress: [2.5, "m"],
  jacket: [2.0, "m"],
  shorts: [0.8, "m"],
  skirt: [1.2, "m"],
};

/**
 * Starting trims and thread per piece, used only to draft a first bill of materials.
 * Thread is in cones of 5,000 m. These are common shop norms, not your own: correct them on the style.
 */
type Trim = { sku: string; name: string; kind: "thread" | "trim" | "packing"; unit: "cone" | "pcs"; qtyPer: number };
const thread = (metres: number): Trim => ({ sku: "THR", name: "Sewing thread 5000 m", kind: "thread", unit: "cone", qtyPer: metres / 5000 });
const trim = (sku: string, name: string, qtyPer: number): Trim => ({ sku, name, kind: "trim", unit: "pcs", qtyPer });
const PACK: Trim[] = [
  trim("LBL-MAIN", "Main label", 1),
  trim("LBL-CARE", "Wash care label", 1),
  { sku: "PKG-POLY", name: "Polybag", kind: "packing", unit: "pcs", qtyPer: 1 },
];
export const STANDARD_TRIMS: Record<string, Trim[]> = {
  shirt: [thread(130), trim("BTN-18L", "Shirt button 18L", 11), ...PACK],
  "t-shirt": [thread(100), ...PACK],
  hoodie: [thread(220), trim("CORD", "Drawcord", 1), ...PACK],
  joggers: [thread(180), trim("CORD", "Drawcord", 1), ...PACK],
  jeans: [thread(260), trim("ZIP-5", "Zip number 5", 1), trim("BTN-SHANK", "Shank button", 1), trim("RIVET", "Rivet", 6), ...PACK],
  trouser: [thread(200), trim("ZIP-3", "Zip number 3", 1), trim("BTN-24L", "Trouser button 24L", 2), ...PACK],
  kurta: [thread(150), trim("BTN-18L", "Shirt button 18L", 5), ...PACK],
  dress: [thread(180), trim("ZIP-INV", "Invisible zip", 1), ...PACK],
  jacket: [thread(300), trim("ZIP-5", "Zip number 5", 1), ...PACK],
  shorts: [thread(130), trim("ZIP-3", "Zip number 3", 1), trim("BTN-24L", "Trouser button 24L", 1), ...PACK],
  skirt: [thread(110), trim("ZIP-INV", "Invisible zip", 1), ...PACK],
};

const COLORS = ["indigo", "navy", "black", "white", "off-white", "ecru", "grey", "gray", "red", "maroon", "blue", "sky blue", "olive", "khaki", "beige", "green", "pink", "yellow", "mustard", "brown", "charcoal", "cream"];
const FABRICS = ["denim", "chambray", "poplin", "oxford", "twill", "linen", "rayon", "viscose", "jersey", "pique", "fleece", "french terry", "terry", "lycra", "cotton", "polyester", "georgette", "crepe", "satin", "corduroy", "canvas", "rib"];
// Letter sizes may omit the separator ("S 80"); numeric waist sizes need one ("32:120", "34-80").
const SIZE_RE = /\b(?:(XXS|XS|S|M|L|XL|XXL|2XL|XXXL|3XL|4XL)\s*[-:=x×]?\s*|(2[2-9]|3\d|4\d|5[0-6])\s*[-:=]\s*)(\d{1,6})\b/gi;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function num(s: string) {
  return Number(s.replace(/,/g, ""));
}

function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}

export function parseDate(text: string, now = new Date()): string | null {
  let m = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (m) return iso(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
  m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s*(20\d{2}))?/i);
  if (!m) {
    const r = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d{2}))?/i);
    if (r) m = [r[0], r[2], r[1], r[3]] as unknown as RegExpMatchArray;
  }
  if (m) {
    const day = +m[1];
    const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    let year = m[3] ? +m[3] : now.getUTCFullYear();
    let d = new Date(Date.UTC(year, mon, day));
    if (!m[3] && d.getTime() < now.getTime() - 86400000) d = new Date(Date.UTC(++year, mon, day));
    return iso(d);
  }
  m = text.match(/\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/);
  if (m && +m[2] <= 12) {
    let year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : now.getUTCFullYear();
    let d = new Date(Date.UTC(year, +m[2] - 1, +m[1]));
    if (!m[3] && d.getTime() < now.getTime()) d = new Date(Date.UTC(++year, +m[2] - 1, +m[1]));
    return iso(d);
  }
  return null;
}

function findGarment(text: string) {
  for (const [re, g] of GARMENTS) if (re.test(text)) return g;
  return null;
}
function findWord(text: string, list: string[]) {
  const t = text.toLowerCase();
  return list.find((w) => new RegExp(`\\b${w}\\b`).test(t)) ?? null;
}
function cap(s: string | null) {
  return s ? s.replace(/\b\w/g, (c) => c.toUpperCase()) : s;
}

export function parseSaleOrder(text: string): SaleOrderDraft {
  const t = text || "";
  const garment = findGarment(t);
  const color = findWord(t, COLORS);
  const fabric = findWord(t, FABRICS);

  const sizes: { size: string; qty: number }[] = [];
  for (const m of t.matchAll(SIZE_RE)) {
    const size = (m[1] ?? m[2]).toUpperCase();
    const qty = num(m[3]);
    if (qty <= 0) continue;
    if (!sizes.some((s) => s.size === size)) sizes.push({ size, qty });
  }
  const qtyMatch = t.match(/(\d[\d,]*)\s*(pcs|pieces|pc|nos|units|qty|garments)\b/i) ?? t.match(/\bqty[:\s]*(\d[\d,]*)/i);
  let quantity = qtyMatch ? num(qtyMatch[1]) : 0;
  const sizeSum = sizes.reduce((a, s) => a + s.qty, 0);
  if (sizes.length && (!quantity || Math.abs(sizeSum - quantity) > 0)) {
    if (!quantity) quantity = sizeSum;
  }
  const priceMatch = t.match(/(?:@|rs\.?|inr|₹|price|rate)\s*:?\s*(\d[\d,]*(?:\.\d+)?)/i);
  const currency = /\$|usd/i.test(t) ? "USD" : /€|eur/i.test(t) ? "EUR" : "INR";
  const buyerMatch = t.match(/(?:from|buyer|for|customer)[:\s]+([A-Z][\w&.' -]{2,40}?)(?=[,.\n]|$)/);
  const shipDate = parseDate(t);

  const styleName = cap([color, garment].filter(Boolean).join(" ")) || "Untitled style";
  const missing: string[] = [];
  if (!quantity) missing.push("quantity");
  if (!shipDate) missing.push("ship date");
  if (!garment) missing.push("garment type");
  if (!priceMatch) missing.push("unit price");
  if (sizes.length && sizeSum !== quantity) missing.push("size breakdown does not add up to quantity");

  return {
    buyerName: buyerMatch ? buyerMatch[1].trim() : null,
    styleName,
    garmentType: garment,
    fabric: cap(fabric),
    color: cap(color),
    quantity,
    sizes,
    shipDate,
    unitPrice: priceMatch ? num(priceMatch[1]) : null,
    currency,
    notes: null,
    confidence: Math.max(0.2, 1 - missing.length * 0.18),
    missing,
  };
}

type MillInfo = { name: string; fabrics: string | null; defaultRate: number | null };

function pickMill(fabric: string | null, mills: MillInfo[]) {
  if (!mills.length) return null;
  const f = (fabric ?? "").toLowerCase();
  // Only pick a mill that lists this fabric (or the only mill); otherwise leave it for a person to choose.
  return mills.find((m) => f && (m.fabrics ?? "").toLowerCase().includes(f)) ?? (mills.length === 1 ? mills[0] : null);
}

export function millPOFromOrder(
  order: { number: string; garmentType: string | null; fabric: string | null; color: string | null; quantity: number; shipDate: Date | null },
  mills: MillInfo[],
  wastagePct: number,
): MillPODraft {
  const g = order.garmentType?.toLowerCase() ?? "";
  const [per, unit] = CONSUMPTION[g] ?? [1.5, "m"];
  const quantity = Math.ceil(order.quantity * per * (1 + wastagePct / 100));
  const mill = pickMill(order.fabric, mills);
  const needBy = order.shipDate ? iso(new Date(order.shipDate.getTime() - 21 * 86400000)) : null;
  return {
    millName: mill?.name ?? null,
    fabric: order.fabric ?? (unit === "kg" ? "Cotton jersey" : "Cotton woven"),
    color: order.color,
    gsm: null,
    quantity,
    unit,
    rate: mill?.defaultRate ?? null,
    needBy,
    linkedOrderNumber: order.number,
    reasoning: `${order.quantity} pcs × ${per} ${unit}/pc (${g || "default"} consumption) + ${wastagePct}% wastage = ${quantity} ${unit}.`,
  };
}

export function parseVoicePO(transcript: string, mills: MillInfo[]): MillPODraft {
  const t = transcript || "";
  const qm = t.match(/(\d[\d,]*(?:\.\d+)?)\s*(meters?|metres?|mtrs?|m\b|kgs?|kilo|kilograms?|pcs|pieces)/i);
  const unit: "m" | "kg" | "pcs" = qm ? (/k/i.test(qm[2]) ? "kg" : /pc|piece/i.test(qm[2]) ? "pcs" : "m") : "m";
  const fabric = findWord(t, FABRICS);
  const lower = t.toLowerCase();
  const mill = mills.find((m) => lower.includes(m.name.toLowerCase().split(" ")[0])) ?? pickMill(fabric, mills);
  const rate = t.match(/(?:rate|@|rs\.?|₹|rupees?)\s*(\d[\d,]*(?:\.\d+)?)/i);
  const gsm = t.match(/(\d{2,3})\s*gsm/i);
  const so = t.match(/\bSO[-\s]?(\d+)\b/i);
  return {
    millName: mill?.name ?? null,
    fabric: cap(fabric) ?? "Fabric (check)",
    color: cap(findWord(t, COLORS)),
    gsm: gsm ? +gsm[1] : null,
    quantity: qm ? num(qm[1]) : 0,
    unit,
    rate: rate ? num(rate[1]) : mill?.defaultRate ?? null,
    needBy: parseDate(t),
    linkedOrderNumber: so ? `SO-${so[1]}` : null,
    reasoning: "Parsed from the transcript with offline rules. Check quantity, mill and rate.",
  };
}

export function classifyInbound(body: string, role: "supervisor" | "buyer" | "unknown"): InboundIntent {
  const t = body || "";
  const lot = t.match(/\bLOT[-\s#]?(\d+)\b/i);
  const so = t.match(/\bSO[-\s#]?(\d+)\b/i);
  const stage = /cut/i.test(t)
    ? "cutting"
    : /stitch|sew|silai/i.test(t)
      ? "stitching"
      : /finish|iron|press|check/i.test(t)
        ? "finishing"
        : /pack/i.test(t)
          ? "packing"
          : null;
  const qty = t.replace(/\bLOT[-\s#]?\d+\b/i, "").match(/(\d[\d,]*)/);

  if (lot && stage && qty) {
    return { intent: "production_update", lotNumber: `LOT-${lot[1]}`, orderNumber: null, stage, qty: num(qty[1]) };
  }
  if (/status|update\??|kab|when|where/i.test(t) && (so || lot)) {
    return { intent: "status_query", lotNumber: lot ? `LOT-${lot[1]}` : null, orderNumber: so ? `SO-${so[1]}` : null, stage: null, qty: null };
  }
  if (role !== "supervisor" && (findGarment(t) || /order|po\b|pcs|pieces/i.test(t))) {
    return { intent: "new_order", lotNumber: null, orderNumber: null, stage: null, qty: null };
  }
  return { intent: "other", lotNumber: null, orderNumber: null, stage: null, qty: null };
}

export function reviewRisks(input: RiskInput): RiskReview {
  const now = Date.now();
  const risks: RiskReview["risks"] = [];
  for (const o of input.orders) {
    if (!o.shipDate) {
      risks.push({ ref: o.number, level: "low", reason: "No ship date set.", action: "Confirm the ship date with the buyer." });
      continue;
    }
    const days = Math.round((new Date(o.shipDate).getTime() - now) / 86400000);
    const pct = o.qty ? o.produced / o.qty : 0;
    if (days < 0 && pct < 1) {
      risks.push({ ref: o.number, level: "high", reason: `Ship date passed ${-days} day(s) ago with ${Math.round(pct * 100)}% packed.`, action: "Agree a revised date with the buyer today." });
    } else if (o.status === "draft" && days < 30) {
      risks.push({ ref: o.number, level: days < 14 ? "high" : "medium", reason: `Still a draft and ships in ${days} days.`, action: "Review and approve, or reject the order." });
    } else if (days <= 10 && pct < 0.6) {
      risks.push({ ref: o.number, level: "high", reason: `${Math.round(pct * 100)}% packed with ${days} days left.`, action: "Add an extra shift or split the lot to another line." });
    } else if (o.status === "approved" && o.fabricPOs === "none" && days < 40) {
      // Approved but not in production yet and no fabric ordered.
      risks.push({ ref: o.number, level: days < 25 ? "high" : "medium", reason: `No fabric PO and ships in ${days} days.`, action: "Draft and approve the mill PO now." });
    } else if (days <= 21 && pct < 0.3) {
      risks.push({ ref: o.number, level: "medium", reason: `${Math.round(pct * 100)}% packed with ${days} days left.`, action: "Check cutting and stitching capacity this week." });
    }
  }
  const order = { high: 0, medium: 1, low: 2 };
  risks.sort((a, b) => order[a.level] - order[b.level]);
  const highs = risks.filter((r) => r.level === "high").length;
  return {
    summary: risks.length ? `${risks.length} order(s) need attention, ${highs} high risk.` : "No delivery risks found in open orders.",
    risks: risks.slice(0, 10),
  };
}

// ---------------------------------------------------------------- Hindi number words

const HI_UNITS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, che: 6, saat: 7, aath: 8, ath: 8, nau: 9,
  das: 10, dus: 10, gyarah: 11, gyaarah: 11, barah: 12, baarah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18,
  unnees: 19, bees: 20, ikkees: 21, bais: 22, baees: 22, teis: 23, chaubees: 24, pachees: 25, pachchees: 25, chhabbees: 26, sattais: 27,
  athais: 28, untees: 29, tees: 30, paintees: 35, chalees: 40, chaalees: 40, paintalees: 45, pachaas: 50, pachas: 50, sattar: 70,
  assi: 80, nabbe: 90, nabbe_: 90,
};
const HI_MULT: Record<string, number> = { sau: 100, hazaar: 1000, hazar: 1000, hajaar: 1000, lakh: 100000, lac: 100000 };
const HI_FRACTION: Record<string, number> = { dedh: 1.5, dhai: 2.5, dhaai: 2.5 };
// Small words that are also common English/Hindi words: only treated as numbers before a multiplier ("do sau").
const AMBIGUOUS = new Set(["do", "che", "ath", "saat", "ek", "teen", "char", "nau"]);

/**
 * Turn spoken Hindi numbers into digits: "do sau das rupaye" -> "210 rupaye", "nau sau meter" -> "900 meter",
 * "dedh hazaar" -> "1500", "pachees november" -> "25 november". Ambiguous short words are only converted
 * when they are part of a phrase with sau/hazaar/lakh.
 */
export function normaliseHindiNumbers(text: string): string {
  const parts = text.split(/(\s+)/);
  const out: string[] = [];
  let i = 0;
  const kind = (w: string) => {
    const k = w.toLowerCase().replace(/[^a-z]/g, "");
    if (k in HI_MULT) return "mult";
    if (k in HI_FRACTION) return "frac";
    if (k in HI_UNITS) return "unit";
    return null;
  };
  while (i < parts.length) {
    if (!kind(parts[i])) {
      out.push(parts[i++]);
      continue;
    }
    // Collect a run of number words (skipping whitespace between them).
    const run: string[] = [];
    let j = i;
    while (j < parts.length && (kind(parts[j]) || (/^\s+$/.test(parts[j]) && j + 1 < parts.length && kind(parts[j + 1])))) {
      if (!/^\s+$/.test(parts[j])) run.push(parts[j].toLowerCase().replace(/[^a-z]/g, ""));
      j++;
    }
    const hasMult = run.some((w) => w in HI_MULT);
    const convertible = hasMult || run.some((w) => w in HI_UNITS && !AMBIGUOUS.has(w));
    if (!convertible) {
      out.push(...parts.slice(i, j));
      i = j;
      continue;
    }
    let total = 0;
    let current = 0;
    for (const w of run) {
      if (w in HI_FRACTION) current = HI_FRACTION[w];
      else if (w in HI_UNITS) current += HI_UNITS[w];
      else if (HI_MULT[w] === 100) current = (current || 1) * 100;
      else {
        total += (current || 1) * HI_MULT[w];
        current = 0;
      }
    }
    out.push(String(Math.round(total + current)));
    i = j;
  }
  return out.join("");
}

// ---------------------------------------------------------------- Devanagari (WhatsApp voice notes)

const DEVA_WORDS: [RegExp, string][] = (
  [
    ["लॉट|लोट|लाट", "LOT"], ["कटिंग|कटाई|काटे|काटा|कट", "cutting"], ["सिलाई|सिले|सिला|स्टिचिंग|सिल", "stitching"], ["फिनिशिंग|फिनिश|प्रेस", "finishing"],
    ["पैकिंग|पैक", "packing"], ["पीसेज|पीसेस|पीस", "pcs"], ["मीटर", "meter"], ["कॉटन", "cotton"], ["डेनिम", "denim"], ["चाहिए|चाहिये", "chahiye"], ["तक", "tak"], ["तारीख|तारीख़", "tareekh"], ["धागा|धागे", "dhaga"], ["किलो", "kg"], ["टास्क", "TASK"], ["काम", "kaam"], ["मेरा|मेरे|मेरी", "mera"],
    ["हाज़िर|हाजिर|हाज़िरी|हाजिरी|उपस्थित", "present"], ["आ गया|आ गई|आ गयी|आगया", "aa gaya"], ["जा रहा|जा रही", "ja raha"], ["छुट्टी", "chhutti"],
    ["हो गया|हो गई|पूरा|खत्म|ख़त्म", "ho gaya"], ["वेतन|पगार|तनख्वाह|तनख़्वाह|पैसा|पैसे", "pagar"], ["आज", "aaj"], ["बिक्री", "sales"], ["स्टॉक", "stock"], ["कितना|कितनी|कितने", "kitna"],
    ["खर्चा|खर्च|ख़र्च", "kharcha"], ["रुपये|रुपए|रुपया", "rupees"], ["ऑर्डर|आर्डर", "order"],
    ["सौ", "sau"], ["हज़ार|हजार", "hazaar"], ["लाख", "lakh"], ["डेढ़|डेढ", "dedh"], ["ढाई", "dhai"], ["एक", "ek"], ["दो", "do"], ["तीन", "teen"], ["चार", "char"],
    ["पांच|पाँच", "paanch"], ["छह|छः|छे", "chhe"], ["सात", "saat"], ["आठ", "aath"], ["नौ", "nau"], ["दस", "das"], ["बीस", "bees"], ["पच्चीस", "pachees"], ["तीस", "tees"],
    ["चालीस", "chalees"], ["पचास", "pachaas"], ["साठ", "saath"], ["सत्तर", "sattar"], ["अस्सी", "assi"], ["नब्बे", "nabbe"],
  ] as const
).map(([w, r]) => [new RegExp(`(?<![\\p{L}\\p{M}])(?:${w})(?![\\p{L}\\p{M}])`, "gu"), r]);

/** Swap the Hindi words and digits the floor uses for the forms the rules already understand. Other text is untouched. */
export function romaniseFloorHindi(text: string): string {
  let t = text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
  if (!/[\u0900-\u097F]/.test(t)) return t;
  for (const [re, r] of DEVA_WORDS) t = t.replace(re, r);
  return t;
}

export type WorkerCommand =
  | { kind: "in" | "out" | "leave" | "tasks" | "pay" | "other" }
  | { kind: "done"; task: string | null }
  | { kind: "count"; lot: string; stage: "cutting" | "stitching" | "finishing" | "packing"; qty: number };

/** What a floor worker means. Only clear messages are acted on; everything else is "other". */
export function parseWorker(raw: string): WorkerCommand {
  const t = normaliseHindiNumbers(romaniseFloorHindi(raw)).toLowerCase();
  const c = classifyInbound(t, "supervisor");
  if (c.intent === "production_update") return { kind: "count", lot: c.lotNumber!, stage: c.stage!, qty: c.qty! };
  const task = t.match(/\btask[-\s#]?(\d+)\b/);
  const finished = /\b(done|complete[d]?|finished|ho gaya|hogaya|ho gayi|khatam|poora|pura)\b/.test(t);
  // "dhaga khatam ho gaya" (thread has run out) is not a finished task: without a task number the message must be only that.
  const onlyFinished = /^\W*(my |mera )?(work |kaam |task )?(is )?(all )?(done|complete[d]?|finished|ho gaya|hogaya|ho gayi|khatam( ho gaya)?|poora ho gaya|pura ho gaya)\W*$/.test(t);
  if (finished && !/\b(not|nahi|nahin)\b/.test(t) && (task || onlyFinished)) return { kind: "done", task: task ? `TASK-${task[1]}` : null };
  if (/\b(leave|chh?utti|absent|nahi aa|nahin aa|not coming)\b/.test(t)) return { kind: "leave" };
  if (/^\W*((clock|check|punch)(ing)? )?out\W*$|\b(bye|ja raha|ja rahi|jaa raha|ghar ja|leaving|going home)\b/.test(t)) return { kind: "out" };
  if (/\b(pay|salary|wage[s]?|pagar|paisa|paise|tankh?wah|vetan)\b/.test(t)) return { kind: "pay" };
  if (/\b(my work|tasks?|mera kaam|kya kaam|kaam (kya|batao|do))\b/.test(t)) return { kind: "tasks" };
  // "in" alone means arrived; inside a sentence ("problem in machine") it means nothing.
  if (!/\b(not|nahi|nahin)\b/.test(t) && /^\W*((clock|check|punch)(ing)? )?in\W*$|\b(i am here|present|hazir|haazir|aa gaya|aa gayi|aagaya|pahunch|reached|good morning)\b/.test(t)) return { kind: "in" };
  return { kind: "other" };
}

export type MillReply = { status: "confirmed" | "in_progress" | "dispatched" | "rejected" | null; po: string | null; date: string | null };
/** A mill answering about a PO: confirmed, being made, dispatched, or cannot supply. */
export function parseMill(raw: string, now = new Date()): MillReply {
  const t = romaniseFloorHindi(raw).toLowerCase();
  const po = t.match(/\bpo[-\s#]?(\d+)\b/);
  const status = /\b(can ?not|can't|cant|reject|not possible|out of stock|nahi|nahin|sorry|no stock)\b/.test(t)
    ? "rejected"
    : /\b(dispatched|shipped|despatched|sent|bhej diya|nikal gaya|in transit|lr)\b/.test(t)
      ? "dispatched"
      : /\b(in process|in progress|running|weaving|knitting|dyeing|ban raha|chal raha)\b/.test(t)
        ? "in_progress"
        : /\b(confirm(ed)?|ok|okay|yes|haan|ha|accepted|done|theek|thik)\b/.test(t)
          ? "confirmed"
          : null;
  return { status, po: po ? `PO-${po[1]}` : null, date: parseWhen(t.replace(/\bpo[-\s#]?\d+/g, ""), now) };
}

export const QUESTIONS = ["late_orders", "sales", "receivables", "payables", "cash", "production", "low_stock", "stock_item", "attendance", "approvals", "quality", "suppliers", "unknown"] as const;
export type Question = (typeof QUESTIONS)[number];
/** Which report answers this question? English and Hinglish. */
export function classifyQuestion(raw: string): Question {
  const t = romaniseFloorHindi(raw).toLowerCase();
  if (/approv|manzoor|waiting for me/.test(t)) return "approvals";
  if (/\b(late|delay|deri|overdue orders?|behind|ship)/.test(t) && !/payment|invoice|paisa/.test(t)) return "late_orders";
  if (/receivable|debtor|owe us|owes|pending payment|payment pending|collect|baki|baaki|outstanding|udhaar/.test(t)) return "receivables";
  if (/payable|we owe|to pay|dena hai|supplier bills?/.test(t)) return "payables";
  if (/\bcash|bank balance|kitna paisa/.test(t)) return "cash";
  if (/sales?\b|bikri|turnover|revenue|invoiced/.test(t)) return "sales";
  if (/attendance|present|absent|kitne log|workers? (came|today)/.test(t)) return "attendance";
  if (/reject|quality|defect|qc\b/.test(t)) return "quality";
  if (/supplier|mill\b|vendor/.test(t)) return "suppliers";
  if (/low stock|reorder|stock (kam|khatam)|running out|shortage/.test(t)) return "low_stock";
  if (/stock|kitna .*(hai|bacha)|how much .*(have|left)|inventory/.test(t)) return "stock_item";
  if (/production|output|wip|lot\b|stitch|cutting|packing|packed|progress/.test(t)) return "production";
  return "unknown";
}

export type BuyLine = { text: string; quantity: number; unit: "m" | "kg" | "pcs" | "cone"; rate: number | null; gsm: number | null };
/**
 * Split a buying note or email into lines. A line starts at a quantity with a unit, so remarks such as
 * "GSM ok as stock" or "need by Friday" never turn into items of their own.
 */
export function parseBuyLines(raw: string): BuyLine[] {
  const t = normaliseHindiNumbers(romaniseFloorHindi(raw));
  const re = /(\d[\d,]*(?:\.\d+)?)\s*(meters?|metres?|mtrs?|mtr|m|kgs?|kilos?|pcs|pieces?|nos|cones?)\b/gi;
  const hits = [...t.matchAll(re)];
  return hits.map((h, i) => {
    const u = h[2].toLowerCase();
    const unit = u.startsWith("k") ? "kg" : u.startsWith("cone") ? "cone" : /^(p|nos)/.test(u) ? "pcs" : "m";
    const after = t.slice(h.index! + h[0].length, hits[i + 1]?.index ?? t.length);
    // The item is named right after the quantity, up to a comma, full stop, line break or a word that starts a condition.
    const cut = after.split(/[,;\n]|\.(?:\s|$)|\b(?:rate|@|need|by|before|tak|chahiye|for|ke liye|and|aur|please|at rs|gsm ok)\b/i)[0];
    // "cotton 200 meter chahiye": the name came first.
    const before = t.slice(i ? hits[i - 1].index! + hits[i - 1][0].length : 0, h.index).split(/[,;\n:.]|\b(?:order|buy|need|bolo|ko|and|aur|send)\b/i).pop() ?? "";
    const rate = after.match(/(?:rate|@|rs\.?|₹)\s*(\d[\d,]*(?:\.\d+)?)/i);
    const gsm = after.match(/(\d{2,3})\s*gsm\b/i);
    const name = (cut.replace(/\d{2,3}\s*gsm/i, "").trim() || before.trim()).replace(/^of\s+/i, "").slice(0, 80);
    return { text: name || "Unnamed item", quantity: num(h[1]), unit, rate: rate ? num(rate[1]) : null, gsm: gsm ? +gsm[1] : null };
  }).slice(0, 20) as BuyLine[];
}

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** parseDate plus the relative dates people say: "next Friday", "tomorrow", "15 tareekh tak", "in 10 days". */
export function parseWhen(raw: string, now = new Date()): string | null {
  const t = normaliseHindiNumbers(romaniseFloorHindi(raw)).toLowerCase();
  const plus = (n: number) => iso(new Date(now.getTime() + n * 86400000));
  const wd = t.match(/\b(next |by |this |on )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (wd) return plus((DAYS.indexOf(wd[2]) - now.getUTCDay() + 7) % 7 || 7);
  if (/\btomorrow\b/.test(t)) return plus(1);
  const inDays = t.match(/\b(?:in|within) (\d{1,3}) days?\b|\b(\d{1,3}) din (?:me|mein|main)\b/);
  if (inDays) return plus(Number(inDays[1] ?? inDays[2]));
  const nth = t.match(/\b(\d{1,2}) tareekh\b/);
  if (nth && +nth[1] >= 1 && +nth[1] <= 31) {
    let d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), +nth[1]));
    if (d.getTime() < now.getTime() - 86400000) d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, +nth[1]));
    return iso(d);
  }
  return parseDate(t, now);
}

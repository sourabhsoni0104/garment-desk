/** GST arithmetic and formats. Pure functions; all money is integer paise. */

export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana",
  "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland",
  "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand",
  "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "96": "Outside India", "97": "Other Territory",
};

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The 15th character of a GSTIN, worked out from the first 14. */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = ALPHABET.indexOf(first14[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return ALPHABET[(36 - (sum % 36)) % 36];
}

/** Format, state code and check character. Says nothing about whether the registration is active. */
export function validGstin(g: string | null | undefined): boolean {
  const s = (g ?? "").trim().toUpperCase();
  return /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s) && s.slice(0, 2) in GST_STATES && gstinCheckChar(s.slice(0, 14)) === s[14];
}
export function stateOf(gstin: string | null | undefined): string | null {
  const c = (gstin ?? "").slice(0, 2);
  return c in GST_STATES ? c : null;
}

/** Same state: half CGST, half SGST. Different state: IGST. The two halves are always equal. */
export function splitGst(taxableMinor: number, pct: number, sellerState: string, placeOfSupply: string) {
  if (sellerState === placeOfSupply) {
    const half = Math.round((taxableMinor * pct) / 200);
    return { cgstMinor: half, sgstMinor: half, igstMinor: 0, totalMinor: taxableMinor + 2 * half };
  }
  const igst = Math.round((taxableMinor * pct) / 100);
  return { cgstMinor: 0, sgstMinor: 0, igstMinor: igst, totalMinor: taxableMinor + igst };
}

export const GST_RATES = [0, 5, 12, 18, 28, 40];

/** Indian financial year (April to March), e.g. "26-27". Uses the India-time date. */
export function financialYear(d: Date): string {
  const i = new Date(d.getTime() + 330 * 60_000);
  const y = i.getUTCMonth() >= 3 ? i.getUTCFullYear() : i.getUTCFullYear() - 1;
  return `${String(y % 100).padStart(2, "0")}-${String((y + 1) % 100).padStart(2, "0")}`;
}

/** Calendar day in India as YYYY-MM-DD. */
export function indiaDay(d = new Date()): string {
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
/** The moment an India-time month (YYYY-MM) starts and ends, as UTC instants. */
export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const off = 330 * 60_000;
  return { start: new Date(Date.UTC(y, m - 1, 1) - off), end: new Date(Date.UTC(y, m, 1) - off) };
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function words(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${words(n % 100)}` : ""}`;
  for (const [size, name] of [[10_000_000, "Crore"], [100_000, "Lakh"], [1000, "Thousand"]] as const) {
    if (n >= size) return `${words(Math.floor(n / size))} ${name}${n % size ? ` ${words(n % size)}` : ""}`;
  }
  return "";
}
/** 125050 paise -> "Rupees One Thousand Two Hundred Fifty and Fifty Paise Only" */
export function amountInWords(minor: number): string {
  const r = Math.floor(minor / 100);
  const p = minor % 100;
  return `Rupees ${r ? words(r) : "Zero"}${p ? ` and ${words(p)} Paise` : ""} Only`;
}

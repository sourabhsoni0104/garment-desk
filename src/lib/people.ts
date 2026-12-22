import "server-only";
import type { Worker } from "@prisma/client";
import { db } from "./db";
import { fmtMoney } from "./format";
import { indiaDay, monthRange } from "./gst";
import { monthlyPay, workdays } from "./planning";

/** Pay for every worker for a month (YYYY-MM), from attendance, counted pieces, advances and payments. */
export async function payroll(factoryId: string, month: string, workerId?: string) {
  const { start, end } = monthRange(month);
  const last = new Date(end.getTime() - 1);
  const workingDays = workdays(`${month}-01`, indiaDay(last)).length;
  const [workers, attendance, pieces, entries] = await Promise.all([
    db.worker.findMany({ where: { factoryId, id: workerId }, orderBy: { name: "asc" } }),
    db.attendance.findMany({ where: { factoryId, workerId, day: { startsWith: month } } }),
    db.productionLog.groupBy({ by: ["workerId"], where: { workerId: workerId ?? { not: null }, lot: { factoryId }, createdAt: { gte: start, lt: end } }, _sum: { qty: true } }),
    db.wageEntry.findMany({ where: { factoryId, workerId, month } }),
  ]);
  return workers.map((w) => ({
    worker: w,
    pay: monthlyPay({
      wageType: w.wageType, wageMinor: w.wageMinor, workingDays,
      attendance: attendance.filter((a) => a.workerId === w.id),
      pieces: pieces.find((p) => p.workerId === w.id)?._sum.qty ?? 0,
      entries: entries.filter((e) => e.workerId === w.id),
    }),
  })).filter((r) => r.worker.active || r.pay.gross || r.pay.due);
}

/** Mark a worker in, out or on leave for today. */
export async function markAttendance(w: Worker, what: "in" | "out" | "leave", source: string) {
  const day = indiaDay();
  const now = new Date();
  const key = { workerId_day: { workerId: w.id, day } };
  const base = { factoryId: w.factoryId, workerId: w.id, day, source };
  const had = await db.attendance.findUnique({ where: key });
  if (what === "in") {
    if (had?.status === "present" && had.inAt) return { row: had, repeat: true };
    return { row: await db.attendance.upsert({ where: key, create: { ...base, status: "present", inAt: now }, update: { status: "present", inAt: now, source } }), repeat: false };
  }
  if (what === "leave") {
    if (had?.status === "present") return { row: had, repeat: true };
    return { row: await db.attendance.upsert({ where: key, create: { ...base, status: "leave" }, update: { status: "leave", source } }), repeat: false };
  }
  if (!had?.inAt) return { row: null, repeat: false };
  return { row: await db.attendance.update({ where: key, data: { outAt: now } }), repeat: false };
}

type Lang = "en" | "hi";
export const langOf = (w: { language: string }): Lang => (w.language === "en" ? "en" : "hi");
const time = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Fixed replies to workers. Written here, never by the AI. */
export const SAY = {
  in: { en: (t: Date) => `✅ Marked present at ${time(t)}.`, hi: (t: Date) => `✅ हाज़िरी लग गई, ${time(t)}।` },
  already: { en: () => "Your attendance for today is already marked.", hi: () => "आपकी आज की हाज़िरी पहले से लगी है।" },
  out: { en: (t: Date) => `👋 Marked out at ${time(t)}.`, hi: (t: Date) => `👋 जाने का समय दर्ज हो गया, ${time(t)}।` },
  noIn: { en: () => "You have not marked in today. Tell your supervisor.", hi: () => "आज आपकी हाज़िरी नहीं लगी है। सुपरवाइज़र को बताएं।" },
  leave: { en: () => "Leave noted for today.", hi: () => "आज की छुट्टी दर्ज हो गई।" },
  count: { en: (l: string, s: string, q: number) => `✅ ${l}: ${q} pieces, ${s}. Recorded in your name.`, hi: (l: string, s: string, q: number) => `✅ ${l}: ${q} पीस, ${HI_STAGE[s] ?? s}। आपके नाम पर दर्ज हो गया।` },
  countFail: { en: (e: string) => `⚠️ ${e}. Ask your supervisor.`, hi: (e: string) => `⚠️ दर्ज नहीं हुआ (${e})। सुपरवाइज़र से पूछें।` },
  tasks: { en: (t: string) => (t ? `Your work:\n${t}\nReply "done TASK-number" when finished.` : "No tasks for you right now."), hi: (t: string) => (t ? `आपका काम:\n${t}\nपूरा होने पर "TASK नंबर हो गया" भेजें।` : "अभी आपके लिए कोई काम नहीं है।") },
  done: { en: (t: string) => `✅ ${t} is done. Thank you.`, hi: (t: string) => `✅ ${t} पूरा हुआ। धन्यवाद।` },
  which: { en: () => "Which task? Send the number, like: done TASK-101", hi: () => "कौन सा काम? नंबर भेजें, जैसे: TASK 101 हो गया" },
  pay: { en: (g: string, a: string, d: string) => `This month so far: earned ${g}, advance ${a}, balance ${d}.`, hi: (g: string, a: string, d: string) => `इस महीने अब तक: कमाई ${g}, एडवांस ${a}, बाकी ${d}।` },
  help: { en: () => 'I did not understand. You can say: "present", "LOT-101 stitching 40", "my work", "done TASK-101", "my pay", "leaving".', hi: () => 'समझ नहीं आया। आप बोल सकते हैं: "हाज़िर", "लॉट 101 सिलाई 40 पीस", "मेरा काम", "टास्क 101 हो गया", "मेरा पगार", "जा रहा हूं"।' },
  noVoice: { en: () => "I could not hear that voice note. Please send it again, or type it.", hi: () => "आवाज़ समझ नहीं आई। फिर से भेजें या लिखकर भेजें।" },
} as const;
const HI_STAGE: Record<string, string> = { cutting: "कटिंग", stitching: "सिलाई", finishing: "फिनिशिंग", packing: "पैकिंग" };

export async function payText(w: Worker) {
  const [row] = await payroll(w.factoryId, indiaDay().slice(0, 7), w.id);
  const p = row?.pay;
  return SAY.pay[langOf(w)](fmtMoney(p?.gross ?? 0), fmtMoney(p?.advance ?? 0), fmtMoney(p?.due ?? 0));
}

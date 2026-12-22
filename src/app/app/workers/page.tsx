import { canApprove } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, fmtMoney, fromMinor, timeAgo } from "@/lib/format";
import { indiaDay } from "@/lib/gst";
import { openModule } from "@/lib/gate";
import { payroll } from "@/lib/people";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, Pill, qty, Table, Tabs, words } from "@/components/fields";
import { Notice, PageHeader, Panel } from "@/components/ui";
import { addTask, addWageEntry, finishTask, markDay, saveWorker } from "../factory-actions";

export const metadata = { title: "Workers and pay" };
const opt = (l: string[]) => l.map((value) => ({ value, label: words(value) }));
const LANG = [{ value: "hi", label: "Hindi" }, { value: "en", label: "English" }];
const PAY = [{ value: "daily", label: "By the day" }, { value: "piece", label: "By the piece" }, { value: "monthly", label: "Monthly" }];
const time = (d: Date | null) => (d ? d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");

export default async function Workers({ searchParams }: { searchParams: Promise<{ tab?: string; day?: string; month?: string }> }) {
  const user = await openModule("people");
  const approver = canApprove(user);
  const sp = await searchParams;
  const tabs = [{ value: "attendance", label: "Attendance" }, { value: "tasks", label: "Tasks" }, ...(approver ? [{ value: "people", label: "People" }, { value: "pay", label: "Pay" }] : [])];
  const tab = tabs.some((t) => t.value === sp.tab) ? sp.tab! : "attendance";
  const f = user.factoryId;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(sp.day ?? "") && sp.day! <= indiaDay() ? sp.day! : indiaDay();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month ?? "") ? sp.month! : indiaDay().slice(0, 7);
  const [workers, marks, tasks, lots, pay] = await Promise.all([
    db.worker.findMany({ where: { factoryId: f }, orderBy: [{ active: "desc" }, { name: "asc" }] }),
    db.attendance.findMany({ where: { factoryId: f, day } }),
    db.task.findMany({ where: { factoryId: f }, include: { worker: true, lot: true }, orderBy: [{ status: "desc" }, { createdAt: "desc" }], take: 80 }),
    db.lot.findMany({ where: { factoryId: f, stage: { not: "dispatched" } }, orderBy: { createdAt: "asc" } }),
    tab === "pay" ? payroll(f, month) : [],
  ]);
  const active = workers.filter((w) => w.active);
  const by = new Map(marks.map((m) => [m.workerId, m]));
  const here = marks.filter((m) => m.status === "present" || m.status === "half").length;
  const people = active.map((w) => ({ value: w.id, label: w.name }));

  return (
    <>
      <PageHeader title="Workers and pay" subtitle="Workers need no login. From their saved number they send a voice note or text on WhatsApp: “hazir”, “lot 101 silai 40 piece”, “mera kaam”, “mera pagar”." />
      <Tabs base="/app/workers" tabs={tabs} current={tab} />
      {active.length === 0 && tab !== "people" && <Notice title="No workers yet">{approver ? "Add them under People, with their WhatsApp numbers." : "Ask an owner or manager to add them."}</Notice>}

      {tab === "attendance" && active.length > 0 && (
        <Panel title={`${here} of ${active.length} here on ${fmtDate(day)}`} action={<form className="flex gap-2"><input type="date" name="day" defaultValue={day} max={indiaDay()} className="input num" aria-label="Day" /><button className="btn-sm">Show</button></form>}>
          <ActionForm key={day} action={markDay} submit="Save attendance" keep className="pb-5 [&>div:last-child]:px-5 [&>div:last-child]:pt-4">
            <input type="hidden" name="day" value={day} />
            <Table head={["Name", "Work", "Status", "Overtime, hours", "In", "Out", "Marked from"]} empty="" rows={active.map((w) => {
              const m = by.get(w.id);
              return [w.name, words(w.skill), <select key="s" name={`s_${w.id}`} defaultValue={m?.status ?? ""} className="input" aria-label={`Status of ${w.name}`}><option value="">Not marked</option>{opt(["present", "half", "absent", "leave"]).map((o) => <option key={o.value} value={o.value}>{o.value === "half" ? "Half day" : o.label}</option>)}</select>, <input key="o" name={`o_${w.id}`} type="number" min={0} max={12} step="0.5" defaultValue={m?.overtimeHours || ""} className="input num w-24" aria-label={`Overtime of ${w.name}`} />, time(m?.inAt ?? null), time(m?.outAt ?? null), m ? (m.source === "whatsapp" ? "WhatsApp" : "App") : ""];
            })} />
          </ActionForm>
        </Panel>
      )}

      {tab === "tasks" && active.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Panel title="Tasks" className="h-fit"><Table head={["Task", "For", "Lot", "Due", "Status"]} empty="No tasks yet." rows={tasks.map((t) => [<span key="t"><span className="num text-xs text-muted">{t.number}</span><span className="block">{t.title}</span></span>, t.worker?.name, t.lot?.number, t.dueAt ? <span key="d" className={t.status === "open" && t.dueAt.toISOString().slice(0, 10) < indiaDay() ? "text-danger" : ""}>{fmtDate(t.dueAt)}</span> : "", t.status === "done" ? <Pill key="s" tone="ok">Done {t.doneAt ? timeAgo(t.doneAt) : ""}</Pill> : <ActionForm key="s" action={finishTask.bind(null, t.id)} submit="Mark done" className="" buttonClass="btn-sm" />])} /></Panel>
          <Panel title="Give a task" className="h-fit">
            <ActionForm action={addTask} submit="Give task">
              <Pick label="Worker" name="workerId" options={people} wide />
              <Field label="What to do" name="title" required wide />
              <Pick label="Lot" name="lotId" empty="None" options={lots.map((l) => ({ value: l.id, label: l.number }))} />
              <Field label="Due" name="dueAt" type="date" />
            </ActionForm>
          </Panel>
        </div>
      )}

      {tab === "people" && approver && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Panel title={`${active.length} working`} className="h-fit">
            {workers.length === 0 ? <p className="p-5 text-sm text-muted">Add the first one on the right.</p> : (
              <ul className="divide-y divide-line">
                {workers.map((w) => (
                  <li key={w.id}><details>
                    <summary className="flex cursor-pointer items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-raised"><span><span className="font-medium">{w.name}</span> <span className="text-muted">{words(w.skill)}{w.active ? "" : ", left"}</span></span><span className="num text-xs text-muted">{w.phone ? `+${w.phone}` : "No WhatsApp"}</span></summary>
                    <div className="border-t border-line bg-page"><WorkerForm w={w} /></div>
                  </details></li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Add a worker" className="h-fit"><WorkerForm /></Panel>
        </div>
      )}

      {tab === "pay" && approver && (
        <div className="grid grid-cols-1 gap-6">
          <Panel title="Pay for the month" className="h-fit" action={<form className="flex flex-wrap gap-2"><input type="hidden" name="tab" value="pay" /><input type="month" name="month" defaultValue={month} className="input num" aria-label="Month" /><button className="btn-sm">Show</button><a className="btn-sm" href={`/api/export/report?name=payroll&month=${month}`}>CSV</a></form>}>
            <Table head={["Name", "Days", "Pieces", "Earned", "Overtime", "Bonus", "Advance", "Cut", "Paid", "Still to pay"]} right={[1, 2, 3, 4, 5, 6, 7, 8, 9]} empty="No workers." rows={pay.map(({ worker: w, pay: p }) => [w.name, p.days, w.wageType === "piece" ? qty(p.pieces) : "", fmtMoney(p.base), fmtMoney(p.overtime), fmtMoney(p.bonus), fmtMoney(p.advance), fmtMoney(p.deduction), fmtMoney(p.paid), <b key="d" className="font-semibold">{fmtMoney(p.due)}</b>])} />
            <p className="px-5 pb-5 text-xs text-muted">Overtime is twice the hourly rate of an 8-hour day. PF, ESI, professional tax and TDS are not worked out here; enter them as deductions.</p>
          </Panel>
          <Panel title="Advance, bonus, deduction or payment" className="h-fit">
            <ActionForm action={addWageEntry} submit="Record" className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-6">
              <Pick label="Worker" name="workerId" options={workers.map((w) => ({ value: w.id, label: w.name }))} wide />
              <Pick label="Type" name="kind" options={[{ value: "advance", label: "Advance given" }, { value: "bonus", label: "Bonus" }, { value: "deduction", label: "Deduction" }, { value: "paid", label: "Wages paid" }]} />
              <Field label="Amount, ₹" name="amount" type="number" required />
              <Field label="For month" name="month" type="month" defaultValue={month} required />
              <Field label="Note" name="note" />
            </ActionForm>
          </Panel>
        </div>
      )}
    </>
  );
}

type W = { id: string; name: string; phone: string | null; language: string; skill: string; wageType: string; wageMinor: number; plant: string | null; active: boolean };
function WorkerForm({ w }: { w?: W }) {
  return (
    <ActionForm action={saveWorker} submit={w ? "Save" : "Add worker"} keep={!!w} buttonClass={w ? "btn-ghost" : "btn"}>
      {w && <input type="hidden" name="id" value={w.id} />}
      <Field label="Name" name="name" defaultValue={w?.name} required />
      <Field label="WhatsApp number" name="phone" defaultValue={w?.phone ?? ""} inputMode="tel" placeholder="98765 43210" />
      <Pick label="Replies in" name="language" options={LANG} defaultValue={w?.language ?? "hi"} />
      <Pick label="Work" name="skill" options={opt(["cutting", "stitching", "finishing", "packing", "helper"])} defaultValue={w?.skill ?? "stitching"} />
      <Pick label="Paid" name="wageType" options={PAY} defaultValue={w?.wageType ?? "daily"} />
      <Field label="Rate, ₹" name="wage" type="number" defaultValue={fromMinor(w?.wageMinor) ?? ""} hint="Per day, piece or month" />
      <Field label="Plant" name="plant" defaultValue={w?.plant ?? ""} />
      {w && <label className="flex items-center gap-2 self-center text-sm"><input type="checkbox" name="active" value="1" defaultChecked={w.active} className="h-4 w-4" />Still works here</label>}
    </ActionForm>
  );
}

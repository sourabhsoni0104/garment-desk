import Link from "next/link";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { canApprove, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, timeAgo } from "@/lib/format";
import { whatsappConfigured } from "@/lib/whatsapp";
import { PageHeader } from "@/components/ui";
import { Submit } from "@/components/submit";
import { simulateInbound } from "../actions";

export const metadata = { title: "WhatsApp inbox" };

const INTENT: Record<string, { label: string; tone: string }> = {
  new_order: { label: "New order", tone: "bg-brand-mist text-link" },
  production_update: { label: "Floor update", tone: "bg-info-bg text-info" },
  attendance: { label: "Attendance", tone: "bg-ok-bg text-ok" },
  task: { label: "Task", tone: "bg-info-bg text-info" },
  pay: { label: "Pay question", tone: "bg-plum-bg text-plum" },
  mill_update: { label: "Mill reply", tone: "bg-aqua-bg text-aqua" },
  approval: { label: "Approval", tone: "bg-brand-mist text-link" },
  expense: { label: "Expense", tone: "bg-warn-bg text-warn" },
  question: { label: "Question", tone: "bg-plum-bg text-plum" },
  status_query: { label: "Status question", tone: "bg-plum-bg text-plum" },
  other: { label: "Other", tone: "bg-raised text-muted" },
};

function linkFor(type: string | null, id: string | null) {
  if (!type || !id) return null;
  if (type === "saleOrder") return { href: `/app/orders/${id}`, label: "Open the draft order" };
  if (type === "purchaseOrder") return { href: `/app/purchase-orders/${id}`, label: "Open the mill PO" };
  if (type === "lot") return { href: `/app/lots/${id}`, label: "Open the lot" };
  return null;
}

export default async function Inbox({ searchParams }: { searchParams: Promise<{ c?: string; new?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const [messages, team, buyers, workers, mills] = await Promise.all([
    db.message.findMany({ where: { factoryId: user.factoryId }, orderBy: { createdAt: "desc" }, take: 300 }),
    db.user.findMany({ where: { factoryId: user.factoryId, phone: { not: null } }, select: { name: true, phone: true } }),
    db.buyer.findMany({ where: { factoryId: user.factoryId, phone: { not: null } }, select: { name: true, phone: true }, take: 50 }),
    db.worker.findMany({ where: { factoryId: user.factoryId, phone: { not: null }, active: true }, select: { name: true, phone: true } }),
    db.mill.findMany({ where: { factoryId: user.factoryId, phone: { not: null } }, select: { name: true, phone: true } }),
  ]);
  const connected = whatsappConfigured() && !!user.factory.waPhoneNumberId;
  const approver = canApprove(user);

  // Who is behind each number: a team member, a saved buyer, or someone we only know by the name they sent.
  const known = new Map<string, { name: string; kind: "Team" | "Buyer" | "Worker" | "Mill" }>();
  for (const b of buyers) known.set(b.phone!, { name: b.name, kind: "Buyer" });
  for (const m of mills) known.set(m.phone!, { name: m.name, kind: "Mill" });
  for (const w of workers) known.set(w.phone!, { name: w.name, kind: "Worker" });
  for (const t of team) known.set(t.phone!, { name: t.name, kind: "Team" });

  // One conversation per phone number, newest first.
  const threads = new Map<string, typeof messages>();
  for (const m of messages) threads.set(m.phone, [...(threads.get(m.phone) ?? []), m]);
  const chats = [...threads.entries()].map(([phone, list]) => {
    const who = known.get(phone);
    const named = list.find((m) => m.direction === "in" && m.senderName)?.senderName;
    return { phone, list, name: who?.name ?? named ?? `+${phone}`, kind: who?.kind ?? ("Unknown" as const), last: list[0] };
  });

  const composing = sp.new === "1" || chats.length === 0;
  const active = composing ? null : (chats.find((c) => c.phone === sp.c) ?? null);
  const shown = active ?? (composing ? null : chats[0]);
  // On phones the list and the conversation are separate steps; on wide screens they sit side by side.
  const focused = !!active || sp.new === "1";

  return (
    <>
      <PageHeader title="WhatsApp inbox" subtitle="Orders, attendance, piece counts, mill replies and questions, read and sorted for you.">
        <span className={`pill normal-case ${connected ? "bg-ok-bg text-ok" : "bg-warn-bg text-warn"}`}>{connected ? "WhatsApp connected" : "WhatsApp not connected"}</span>
      </PageHeader>

      {!connected && (
        <p className="mb-5 rounded-2xl border border-warn/40 bg-warn-bg px-4 py-3 text-sm">
          Real messages will not arrive or be answered until a number is connected. You can still try everything with test messages.{" "}
          <Link className="font-medium underline" href="/app/settings">Connect in Settings</Link>
        </p>
      )}

      <div className="panel grid overflow-hidden lg:h-[calc(100vh-15rem)] lg:min-h-[480px] lg:grid-cols-[320px_1fr]">
        {/* Conversation list */}
        <div className={`flex min-h-0 flex-col border-line lg:border-r ${focused ? "hidden lg:flex" : "flex"}`}>
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">Conversations <span className="num font-normal text-muted">{chats.length}</span></h2>
            {approver && <Link href="/app/inbox?new=1" className="btn-sm">New test message</Link>}
          </div>
          {chats.length === 0 ? (
            <p className="p-4 text-sm text-muted">No messages yet. Send a test message to see how an order is read.</p>
          ) : (
            <ul className="min-h-0 flex-1 overflow-y-auto p-2">
              {chats.map((c) => {
                const on = shown?.phone === c.phone;
                return (
                  <li key={c.phone}>
                    <Link href={`/app/inbox?c=${c.phone}`} aria-current={on ? "true" : undefined} className={`block rounded-xl p-3 ${on ? "bg-raised" : "hover:bg-raised"}`}>
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-medium">{c.name}</span>
                        <span className="num shrink-0 text-[11px] text-muted">{timeAgo(c.last.createdAt)}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted">{c.last.direction === "out" ? "You: " : ""}{c.last.body}</span>
                      <span className="mt-1.5 flex items-center gap-1.5">
                        <span className={`pill normal-case ${c.kind === "Team" ? "bg-info-bg text-info" : c.kind === "Buyer" ? "bg-brand-mist text-link" : "bg-raised text-muted"}`}>{c.kind === "Unknown" ? "New contact" : c.kind}</span>
                        <span className="num text-[11px] text-muted">{c.list.length} {c.list.length === 1 ? "message" : "messages"}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Conversation, or the new test message form */}
        <div className={`min-h-0 flex-col ${focused || chats.length === 0 ? "flex" : "hidden lg:flex"}`}>
          {composing ? (
            approver ? (
              <form action={simulateInbound} className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                  {chats.length > 0 && (
                    <Link href="/app/inbox" className="btn-sm lg:hidden" aria-label="Back to conversations"><ArrowLeft className="h-4 w-4" aria-hidden="true" /></Link>
                  )}
                  <div>
                    <h2 className="text-sm font-semibold">New test message</h2>
                    <p className="text-xs text-muted">Handled like a real message and changes real records. The reply is not sent to anyone.</p>
                  </div>
                </div>
                <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4 sm:grid-cols-2">
                  <div>
                    <label className="label" htmlFor="t-phone">From number</label>
                    <input id="t-phone" name="phone" className="input num" list="known-phones" placeholder="919876543210" required />
                    <datalist id="known-phones">
                      {team.map((s) => <option key={s.phone!} value={s.phone!}>{s.name} (team)</option>)}
                      {workers.map((b) => <option key={b.phone!} value={b.phone!}>{b.name} (worker)</option>)}
                      {mills.map((b) => <option key={b.phone!} value={b.phone!}>{b.name} (mill)</option>)}
                      {buyers.map((b) => <option key={b.phone!} value={b.phone!}>{b.name} (buyer)</option>)}
                    </datalist>
                    <p className="mt-1 text-xs text-muted">Team, worker and mill numbers are recognised. Any other number is treated as a buyer.</p>
                  </div>
                  <div>
                    <label className="label" htmlFor="t-name">Sender name (optional)</label>
                    <input id="t-name" name="name" className="input" placeholder="Rahul, Urban Threads" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="label" htmlFor="t-body">Message</label>
                    <textarea id="t-body" name="body" rows={5} className="input" required placeholder={"Need 300 pcs black cotton t-shirts S:60 M:120 L:120, rate 180, ship 20 Dec"} />
                    <p className="mt-1 text-xs text-muted">Workers: “hazir”, “lot 101 silai 40”. Mills: “PO-101 confirm, 5 Jan”. Owners: “approve SO-103”, “late orders”.</p>
                  </div>
                </div>
                <div className="flex justify-end border-t border-line p-3">
                  <Submit pending="Reading the message…">Send test message</Submit>
                </div>
              </form>
            ) : (
              <p className="p-5 text-sm text-muted">No messages yet. Only owners and managers can send test messages.</p>
            )
          ) : shown ? (
            <>
              <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                <Link href="/app/inbox" className="btn-sm lg:hidden" aria-label="Back to conversations"><ArrowLeft className="h-4 w-4" aria-hidden="true" /></Link>
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold">{shown.name}</h2>
                  <p className="num text-xs text-muted">+{shown.phone} · {shown.kind === "Unknown" ? "not in your contacts" : shown.kind.toLowerCase()}</p>
                </div>
              </div>

              <ol className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-page px-4 py-4">
                {[...shown.list].reverse().map((m, i, all) => {
                  const out = m.direction === "out";
                  const day = fmtDate(m.createdAt);
                  const newDay = i === 0 || fmtDate(all[i - 1].createdAt) !== day;
                  const link = linkFor(m.linkType, m.linkId);
                  const intent = !out && m.intent ? INTENT[m.intent] : null;
                  return (
                    <li key={m.id}>
                      {newDay && <p className="num my-2 text-center text-[11px] text-muted">{day}</p>}
                      <div className={`flex ${out ? "justify-end" : "justify-start"}`}>
                        <div className={`max-w-[85%] rounded-2xl border px-3 py-2 text-sm sm:max-w-[70%] ${out ? "border-brand/30 bg-brand-mist" : "border-line bg-surface"}`}>
                          {out && <p className="mb-0.5 text-[11px] font-medium text-muted">Automatic reply</p>}
                          <p className="whitespace-pre-wrap break-words">{m.body}</p>
                          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                            <span className="num">{timeAgo(m.createdAt)}</span>
                            {intent && <span className={`pill normal-case ${intent.tone}`}>{intent.label}</span>}
                            {m.channel === "simulator" && <span>Test message</span>}
                          </p>
                          {link && !out && (
                            <Link href={link.href} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-link hover:underline">
                              {link.label}
                              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </Link>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>

              {approver && (
                <form action={simulateInbound} className="flex items-end gap-2 border-t border-line p-3">
                  <input type="hidden" name="phone" value={shown.phone} />
                  <input type="hidden" name="name" value={shown.kind === "Unknown" ? shown.name.replace(/^\+\d+$/, "") : shown.name} />
                  <div className="min-w-0 flex-1">
                    <label className="label" htmlFor="reply-body">Send a test message as {shown.name}</label>
                    <textarea id="reply-body" name="body" rows={2} className="input" required placeholder="Type what they would send…" />
                  </div>
                  <Submit className="btn shrink-0" pending="Reading…">Send test</Submit>
                </form>
              )}
            </>
          ) : null}
        </div>
      </div>
    </>
  );
}

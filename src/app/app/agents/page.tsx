import { AGENTS, type AgentKey } from "@/lib/agents";
import { db } from "@/lib/db";
import { fmtDate, timeAgo } from "@/lib/format";
import { openModule } from "@/lib/gate";
import { supplierRecords } from "@/lib/insights";
import { ActionForm } from "@/components/action-form";
import { Pill, Table } from "@/components/fields";
import { PageHeader, Panel } from "@/components/ui";
import { decide, runAgentsNow } from "../factory-actions";

export const metadata = { title: "Agents" };

export default async function Agents() {
  const user = await openModule("agents", true);
  const f = user.factoryId;
  const [all, suppliers] = await Promise.all([db.proposal.findMany({ where: { factoryId: f }, orderBy: { createdAt: "desc" }, take: 200 }), supplierRecords(f)]);
  const open = all.filter((p) => p.status === "open");
  return (
    <>
      <PageHeader title="Agents" subtitle="They check your records every morning and suggest what to do. They cannot order, message or change anything until you approve.">
        <ActionForm action={runAgentsNow} submit="Check now" pending="Checking…" className="" />
      </PageHeader>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {(Object.keys(AGENTS) as AgentKey[]).map((k) => {
          const mine = open.filter((p) => p.agent === k);
          return (
            <Panel key={k} title={AGENTS[k].name} action={<span className="num text-xs text-muted">{mine.length} open</span>} className="h-fit">
              <p className="px-5 pt-4 text-sm text-muted">{AGENTS[k].does}</p>
              {mine.length === 0 ? <p className="px-5 pb-5 pt-2 text-sm">Nothing to suggest.</p> : (
                <ul className="mt-3 divide-y divide-line border-t border-line">
                  {mine.map((p) => {
                    const body = (JSON.parse(p.payload) as { body?: string }).body;
                    return (
                      <li key={p.id} className="px-5 py-4">
                        <p className="text-sm font-medium">{p.title}</p>
                        <p className="mt-0.5 text-xs text-muted">{p.reason}</p>
                        {body && <p className="mt-2 rounded-xl bg-raised p-3 text-sm">{body}</p>}
                        <div className="mt-3 flex flex-wrap gap-2">
                          <ActionForm action={decide.bind(null, p.id, true)} submit={p.action === "draft_po" ? "Draft the PO" : p.action === "whatsapp" ? "Send on WhatsApp" : "Noted"} className="" buttonClass="btn-sm" />
                          {p.action !== "none" && <ActionForm action={decide.bind(null, p.id, false)} submit="Dismiss" className="" buttonClass="btn-sm" />}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          );
        })}
      </div>
      <Panel title="Supplier scores" className="mt-6">
        <p className="px-5 pt-4 text-sm text-muted">Out of 100: half for arriving on time, 35 for quality, 15 for billing at the agreed rate.</p>
        <Table
          head={["Mill", "Score", "Deliveries", "Late", "Rejected", "Overdue now"]}
          right={[2, 3, 4, 5]}
          empty="No mills saved yet."
          rows={suppliers.map((s) => [s.mill.name, s.score == null ? <span key="s" className="text-muted">No deliveries yet</span> : <Pill key="s" tone={s.score >= 80 ? "ok" : s.score >= 60 ? "warn" : "danger"}>{s.score}</Pill>, s.deliveries, s.late, s.received ? `${((s.rejected / s.received) * 100).toFixed(1)}%` : "0%", s.overdue.length])}
        />
      </Panel>
      <Panel title="Decided" className="mt-6">
        <Table head={["Suggestion", "Decision", "By", "When"]} empty="Nothing decided yet." rows={all.filter((p) => p.status !== "open").slice(0, 20).map((p) => [p.title, p.status, p.decidedBy, <span key="t" title={fmtDate(p.decidedAt)}>{p.decidedAt ? timeAgo(p.decidedAt) : ""}</span>])} />
      </Panel>
    </>
  );
}

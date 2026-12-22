import Link from "next/link";
import { redirect } from "next/navigation";
import { canApprove, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { hasFeature } from "@/lib/features";
import { fmtDate, fmtMoney } from "@/lib/format";
import { ActionForm } from "@/components/action-form";
import { Pill, qty } from "@/components/fields";
import { PageHeader, Panel } from "@/components/ui";
import { approveMany, clearBillFlag, decide } from "../factory-actions";

export const metadata = { title: "Approvals" };

function Row({ value, title, detail, href, side }: { value: string; title: React.ReactNode; detail: string; href: string; side?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-5 py-3">
      <input type="checkbox" name="doc" value={value} aria-label={`Select ${href.split("/").pop()}`} className="mt-1 h-4 w-4 accent-[var(--c-brand)]" />
      <Link href={href} className="min-w-0 flex-1 hover:underline">
        <span className="block text-sm">{title}</span>
        <span className="block text-xs text-muted">{detail}</span>
      </Link>
      {side}
    </li>
  );
}

export default async function Approvals() {
  const user = await requireUser();
  if (!canApprove(user)) redirect("/app");
  const f = user.factoryId;
  const [orders, pos, bills, proposals] = await Promise.all([
    db.saleOrder.findMany({ where: { factoryId: f, status: "draft" }, orderBy: { createdAt: "desc" }, take: 50 }),
    db.purchaseOrder.findMany({ where: { factoryId: f, status: "draft" }, include: { saleOrder: { select: { number: true } } }, orderBy: [{ millName: "asc" }, { createdAt: "asc" }], take: 100 }),
    db.supplierBill.findMany({ where: { factoryId: f, status: "open", flag: { not: null } }, take: 50 }),
    hasFeature(user.factory, "agents") ? db.proposal.findMany({ where: { factoryId: f, status: "open" }, orderBy: { createdAt: "desc" }, take: 50 }) : [],
  ]);
  // Grouped by mill, so one supplier's materials are decided together.
  const byMill = new Map<string, typeof pos>();
  for (const p of pos) byMill.set(p.millName ?? "No supplier chosen", [...(byMill.get(p.millName ?? "No supplier chosen") ?? []), p]);

  return (
    <>
      <PageHeader title="Approvals" subtitle="Everything drafted by the AI, the planner or your team. Nothing is ordered or confirmed until you approve it here." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title="Purchase orders" className="h-fit" action={<span className="num text-xs text-muted">{pos.length}</span>}>
          {pos.length === 0 ? <p className="p-5 text-sm text-muted">No purchase orders waiting.</p> : (
            <ActionForm action={approveMany} submit="Approve ticked" pending="Approving…" className="pb-5 [&>div:last-child]:px-5 [&>div:last-child]:pt-4" footer={<label className="flex items-center gap-2 text-sm"><input type="checkbox" name="then" value="send" className="h-4 w-4" />Also send to the mills</label>}>
              {[...byMill].map(([mill, list]) => (
                <section key={mill}>
                  <h3 className="flex justify-between gap-3 border-b border-line bg-raised px-5 py-2 text-xs font-semibold">
                    <span>{mill}</span>
                    <span className="num">{fmtMoney(list.reduce((a, p) => a + Math.round((p.rateMinor ?? 0) * p.quantity), 0))}</span>
                  </h3>
                  <ul className="divide-y divide-line">
                    {list.map((p) => <Row key={p.id} value={`po:${p.id}`} href={`/app/purchase-orders/${p.id}`} title={<><span className="num font-medium">{p.number}</span> {p.fabric}</>} detail={`${qty(p.quantity)} ${p.unit}${p.saleOrder ? ` for ${p.saleOrder.number}` : ""}${p.needBy ? `, needed by ${fmtDate(p.needBy)}` : ""}`} side={p.rateMinor == null ? <Pill tone="warn">No rate</Pill> : null} />)}
                  </ul>
                </section>
              ))}
            </ActionForm>
          )}
        </Panel>
        <div className="space-y-6">
          <Panel title="Sale orders" action={<span className="num text-xs text-muted">{orders.length}</span>}>
            {orders.length === 0 ? <p className="p-5 text-sm text-muted">No sale orders waiting.</p> : (
              <ActionForm action={approveMany} submit="Approve ticked" pending="Approving…" className="pb-5 [&>div:last-child]:px-5 [&>div:last-child]:pt-4">
                <ul className="divide-y divide-line">
                  {orders.map((o) => <Row key={o.id} value={`so:${o.id}`} href={`/app/orders/${o.id}`} title={<><span className="num font-medium">{o.number}</span> {o.styleName}</>} detail={`${o.buyerName ?? "Unknown buyer"}, ${qty(o.quantity)} pcs, ships ${fmtDate(o.shipDate)}`} side={o.aiConfidence != null && o.aiConfidence < 0.7 ? <Pill tone="warn">Check closely</Pill> : null} />)}
                </ul>
              </ActionForm>
            )}
          </Panel>
          {bills.length > 0 && (
            <Panel title="Supplier bills to check">
              <ul className="divide-y divide-line">
                {bills.map((b) => (
                  <li key={b.id} className="px-5 py-3 text-sm">
                    <p className="font-medium">{b.supplier} <span className="num">{b.number}</span></p>
                    <p className="mb-2 mt-0.5 text-danger">{b.flag}</p>
                    <ActionForm action={clearBillFlag.bind(null, b.id)} submit="Accept as is" className="" buttonClass="btn-sm" />
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          <Panel title="Suggestions from agents" action={<Link href="/app/agents" className="text-sm text-link hover:underline">Agents</Link>}>
            {proposals.length === 0 ? <p className="p-5 text-sm text-muted">No suggestions waiting.</p> : (
              <ul className="divide-y divide-line">
                {proposals.map((p) => (
                  <li key={p.id} className="px-5 py-3">
                    <p className="text-sm font-medium">{p.title}</p>
                    <p className="mb-2 mt-0.5 text-xs text-muted">{p.reason}</p>
                    <div className="flex flex-wrap gap-2">
                      <ActionForm action={decide.bind(null, p.id, true)} submit={p.action === "draft_po" ? "Draft the PO" : p.action === "whatsapp" ? "Send the message" : "Noted"} className="" buttonClass="btn-sm" />
                      {p.action !== "none" && <ActionForm action={decide.bind(null, p.id, false)} submit="Dismiss" className="" buttonClass="btn-sm" />}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

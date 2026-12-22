import { ChevronDown } from "lucide-react";
import { canApprove, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader, Panel } from "@/components/ui";
import { fmtMoney, fromMinor } from "@/lib/format";
import { headers } from "next/headers";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/fields";
import { hasFeature } from "@/lib/features";
import { Submit } from "@/components/submit";
import { setPortal } from "../factory-actions";
import { deleteMill, saveMill } from "../actions";

export const metadata = { title: "Mills" };

export default async function Mills() {
  const user = await requireUser();
  const mills = await db.mill.findMany({
    where: { factoryId: user.factoryId },
    include: { _count: { select: { purchaseOrders: true } } },
    orderBy: { name: "asc" },
  });
  const approver = canApprove(user);
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const fabricsOf = (s: string | null) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);

  return (
    <>
      <PageHeader title="Mills" subtitle="Your suppliers of fabric, thread and trims. The fabrics and usual rate you save here decide which mill a drafted PO goes to." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title="All mills" action={<span className="num text-xs text-muted">{mills.length}</span>} className="h-fit">
          {mills.length === 0 ? (
            <p className="p-5 text-sm text-muted">No mills yet. Add the mills you buy from, with the fabrics each one supplies.</p>
          ) : (
            <ul className="divide-y divide-line">
              {mills.map((m) => (
                <li key={m.id}>
                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-3 hover:bg-raised [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{m.name}</span>
                        <span className="mt-1 flex flex-wrap gap-1">
                          {fabricsOf(m.fabrics).length === 0 ? (
                            <span className="text-xs text-muted">No fabrics listed</span>
                          ) : (
                            fabricsOf(m.fabrics).map((f) => <span key={f} className="pill normal-case bg-raised text-ink">{f}</span>)
                          )}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-xs text-muted">
                        <span className="num block text-sm font-medium text-ink">{m.defaultRateMinor != null ? fmtMoney(m.defaultRateMinor) : "No rate"}</span>
                        <span className="num">{m._count.purchaseOrders}</span> {m._count.purchaseOrders === 1 ? "PO" : "POs"}
                      </span>
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <div className="border-t border-line bg-page px-5 py-4">
                      <form action={saveMill} className="grid gap-3 sm:grid-cols-2">
                        <input type="hidden" name="id" value={m.id} />
                        <div><label className="label" htmlFor={`n-${m.id}`}>Name</label><input id={`n-${m.id}`} name="name" defaultValue={m.name} className="input" required /></div>
                        <div><label className="label" htmlFor={`r-${m.id}`}>Usual rate, ₹ per unit</label><input id={`r-${m.id}`} name="defaultRate" type="number" step="0.01" defaultValue={fromMinor(m.defaultRateMinor) ?? ""} className="input num" /></div>
                        <div className="sm:col-span-2"><label className="label" htmlFor={`f-${m.id}`}>Fabrics, separated by commas</label><input id={`f-${m.id}`} name="fabrics" defaultValue={m.fabrics ?? ""} className="input" /></div>
                        <div><label className="label" htmlFor={`p-${m.id}`}>WhatsApp number</label><input id={`p-${m.id}`} name="phone" defaultValue={m.phone ?? ""} className="input num" /></div>
                        <div><label className="label" htmlFor={`e-${m.id}`}>Email</label><input id={`e-${m.id}`} name="email" type="email" defaultValue={m.email ?? ""} className="input" /></div>
                        <Field label="GSTIN" name="gstin" defaultValue={m.gstin ?? ""} maxLength={15} />
                        <Field label="Usual delivery time, days" name="leadTimeDays" type="number" defaultValue={m.leadTimeDays} />
                        <div className="sm:col-span-2"><Submit pending="Saving…">Save changes</Submit></div>
                      </form>
                      {approver && hasFeature(user.factory, "whatsapp") && (
                        <div className="mt-4 border-t border-line pt-4">
                          <p className="text-sm font-medium">Private page for this mill</p>
                          <p className="mt-0.5 text-xs text-muted">They can confirm orders, give dates and see their bills without signing in. Send it only to them.</p>
                          {m.portalToken && <p className="num mt-2 break-all rounded-xl bg-raised p-3 text-xs">{origin}/v/{m.portalToken}</p>}
                          <div className="mt-2 flex flex-wrap gap-2">
                            <ActionForm action={setPortal.bind(null, m.id, true)} submit={m.portalToken ? "Replace the link" : "Create a link"} className="" buttonClass="btn-sm" />
                            {m.portalToken && <ActionForm action={setPortal.bind(null, m.id, false)} submit="Switch off" className="" buttonClass="btn-sm" />}
                          </div>
                        </div>
                      )}
                      {approver && (
                        <form action={deleteMill.bind(null, m.id)} className="mt-3 border-t border-line pt-3">
                          <button className="text-xs font-medium text-danger hover:underline">Delete this mill</button>
                        </form>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <form action={saveMill} className="panel h-fit">
          <div className="border-b border-line px-5 py-4"><h2 className="text-base font-semibold">Add a mill</h2></div>
          <div className="space-y-3 p-5">
            <div><label className="label" htmlFor="new-name">Name</label><input id="new-name" name="name" className="input" required /></div>
            <div>
              <label className="label" htmlFor="new-fabrics">Fabrics, separated by commas</label>
              <input id="new-fabrics" name="fabrics" className="input" placeholder="denim, chambray, poplin" />
            </div>
            <div><label className="label" htmlFor="new-rate">Usual rate, ₹ per unit</label><input id="new-rate" name="defaultRate" type="number" step="0.01" className="input num" /></div>
            <div><label className="label" htmlFor="new-phone">WhatsApp number</label><input id="new-phone" name="phone" className="input num" placeholder="98765 43210" /></div>
            <Field label="GSTIN" name="gstin" maxLength={15} />
            <Field label="Usual delivery time, days" name="leadTimeDays" type="number" defaultValue={14} />
            <div><label className="label" htmlFor="new-email">Email</label><input id="new-email" name="email" type="email" className="input" /></div>
          </div>
          <div className="border-t border-line p-4"><Submit className="btn w-full" pending="Saving…">Add mill</Submit></div>
        </form>
      </div>
    </>
  );
}

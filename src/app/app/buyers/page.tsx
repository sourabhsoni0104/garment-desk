import { ChevronDown } from "lucide-react";
import { canApprove, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader, Panel } from "@/components/ui";
import { Field } from "@/components/fields";
import { Submit } from "@/components/submit";
import { deleteBuyer, saveBuyer } from "../actions";

export const metadata = { title: "Buyers" };

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}

export default async function Buyers() {
  const user = await requireUser();
  const buyers = await db.buyer.findMany({
    where: { factoryId: user.factoryId },
    include: { _count: { select: { saleOrders: true } } },
    orderBy: { name: "asc" },
  });
  const approver = canApprove(user);
  return (
    <>
      <PageHeader title="Buyers" subtitle="The brands and retailers you supply. A buyer’s WhatsApp number links their messages to them." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title="All buyers" action={<span className="num text-xs text-muted">{buyers.length}</span>} className="h-fit">
          {buyers.length === 0 ? (
            <p className="p-5 text-sm text-muted">No buyers yet. Add one here, or they are added when they first message you on WhatsApp.</p>
          ) : (
            <ul className="divide-y divide-line">
              {buyers.map((b) => (
                <li key={b.id}>
                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-3 hover:bg-raised [&::-webkit-details-marker]:hidden">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-raised text-xs font-semibold text-muted" aria-hidden="true">{initials(b.name)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{b.name}</span>
                        <span className="block truncate text-xs text-muted">
                          <span className="num">{b.phone ? `+${b.phone}` : "No WhatsApp number"}</span>
                          {b.email ? ` · ${b.email}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-xs text-muted">
                        <span className="num block text-sm font-medium text-ink">{b._count.saleOrders}</span>
                        {b._count.saleOrders === 1 ? "order" : "orders"}
                      </span>
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <div className="border-t border-line bg-page px-5 py-4">
                      <form action={saveBuyer} className="grid gap-3 sm:grid-cols-2">
                        <input type="hidden" name="id" value={b.id} />
                        <div><label className="label" htmlFor={`n-${b.id}`}>Name</label><input id={`n-${b.id}`} name="name" defaultValue={b.name} className="input" required /></div>
                        <div><label className="label" htmlFor={`p-${b.id}`}>WhatsApp number</label><input id={`p-${b.id}`} name="phone" defaultValue={b.phone ?? ""} className="input num" /></div>
                        <div><label className="label" htmlFor={`e-${b.id}`}>Email</label><input id={`e-${b.id}`} name="email" type="email" defaultValue={b.email ?? ""} className="input" /></div>
                        <div><label className="label" htmlFor={`g-${b.id}`}>GSTIN</label><input id={`g-${b.id}`} name="gstin" defaultValue={b.gstin ?? ""} className="input num" /></div>
                        <Field label="Billing address" name="address" defaultValue={b.address ?? ""} />
                        <Field label="PIN code" name="pincode" defaultValue={b.pincode ?? ""} maxLength={6} inputMode="numeric" />
                        <Field label="Days to pay" name="creditDays" type="number" defaultValue={b.creditDays} />
                        <div className="sm:col-span-2"><label className="label" htmlFor={`o-${b.id}`}>Notes</label><textarea id={`o-${b.id}`} name="notes" defaultValue={b.notes ?? ""} className="input" rows={2} /></div>
                        <div className="sm:col-span-2"><Submit pending="Saving…">Save changes</Submit></div>
                      </form>
                      {approver && (
                        <form action={deleteBuyer.bind(null, b.id)} className="mt-3 border-t border-line pt-3">
                          <button className="text-xs font-medium text-danger hover:underline">Delete this buyer</button>
                        </form>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <form action={saveBuyer} className="panel h-fit">
          <div className="border-b border-line px-5 py-4"><h2 className="text-base font-semibold">Add a buyer</h2></div>
          <div className="space-y-3 p-5">
            <div><label className="label" htmlFor="new-name">Name</label><input id="new-name" name="name" className="input" required /></div>
            <div><label className="label" htmlFor="new-phone">WhatsApp number</label><input id="new-phone" name="phone" className="input num" placeholder="98765 43210" /></div>
            <div><label className="label" htmlFor="new-email">Email</label><input id="new-email" name="email" type="email" className="input" /></div>
            <div><label className="label" htmlFor="new-gstin">GSTIN</label><input id="new-gstin" name="gstin" className="input num" /></div>
            <Field label="Billing address" name="address" />
            <Field label="PIN code" name="pincode" maxLength={6} inputMode="numeric" />
            <Field label="Days to pay" name="creditDays" type="number" defaultValue={30} />
            <div><label className="label" htmlFor="new-notes">Notes</label><textarea id="new-notes" name="notes" rows={2} className="input" placeholder="Payment terms, label instructions…" /></div>
          </div>
          <div className="border-t border-line p-4"><Submit className="btn w-full" pending="Saving…">Add buyer</Submit></div>
        </form>
      </div>
    </>
  );
}

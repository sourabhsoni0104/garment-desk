import Link from "next/link";
import { db } from "@/lib/db";
import { fmtDate, fmtMoney, fromMinor } from "@/lib/format";
import { GST_STATES, indiaDay, stateOf, validGstin } from "@/lib/gst";
import { openModule } from "@/lib/gate";
import { gstSummary, isOverdue, netCash, openBills, openInvoices, salesByDay } from "@/lib/insights";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, Pill, Table, Tabs } from "@/components/fields";
import { Notice, PageHeader, Panel, Stat, StatBar } from "@/components/ui";
import { DayBars } from "../day-bars";
import { addExpense, createInvoice, recordPayment } from "../factory-actions";

export const metadata = { title: "Money and GST" };
const TABS = [["invoices", "Invoices"], ["bills", "Supplier bills"], ["payments", "Payments"], ["expenses", "Expenses"], ["gst", "GST"]].map(([value, label]) => ({ value, label }));

export default async function Money({ searchParams }: { searchParams: Promise<{ tab?: string; order?: string; month?: string }> }) {
  const user = await openModule("invoicing", true);
  const sp = await searchParams;
  const tab = TABS.some((t) => t.value === sp.tab) ? sp.tab! : "invoices";
  const f = user.factoryId;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month ?? "") ? sp.month! : indiaDay().slice(0, 7);
  const [due, bills, cash, days, orders, invoices, payments, expenses, gst] = await Promise.all([
    openInvoices(f), openBills(f), netCash(f), salesByDay(f, 30),
    db.saleOrder.findMany({ where: { factoryId: f, status: { in: ["approved", "in_production", "dispatched"] }, currency: "INR" }, include: { buyer: true, style: true, invoices: { where: { status: "issued" } } }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.invoice.findMany({ where: { factoryId: f }, include: { payments: true }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.payment.findMany({ where: { factoryId: f }, include: { invoice: true, bill: true }, orderBy: { paidAt: "desc" }, take: 60 }),
    db.expense.findMany({ where: { factoryId: f }, orderBy: { spentAt: "desc" }, take: 60 }),
    gstSummary(f, month),
  ]);
  const sum = (r: { balance: number }[]) => r.reduce((a, x) => a + x.balance, 0);
  const toBill = orders.map((o) => ({ ...o, left: o.quantity - o.invoices.reduce((a, i) => a + i.qty, 0) })).filter((o) => o.left > 0);
  const chosen = toBill.find((o) => o.id === sp.order);
  const net = (k: "cgst" | "sgst" | "igst") => gst[k];

  return (
    <>
      <PageHeader title="Money and GST" subtitle="Invoices out, bills in, and what is still owed each way." />
      <StatBar>
        <Stat label="Customers owe you" value={fmtMoney(sum(due))} hint={`${due.filter((i) => isOverdue(i.dueDate)).length} overdue`} />
        <Stat label="You owe suppliers" value={fmtMoney(sum(bills))} hint={`${bills.filter((b) => isOverdue(b.dueDate)).length} overdue`} />
        <Stat label="Net cash recorded here" value={fmtMoney(cash)} />
        <Stat label="Sales, last 30 days" value={fmtMoney(days.reduce((a, d) => a + d.minor, 0))} hint="before GST" />
      </StatBar>
      <div className="mt-6"><Tabs base="/app/money" tabs={TABS} current={tab} /></div>

      {tab === "invoices" && (
        <>
          {!validGstin(user.factory.gstin) && <Notice tone="warn" title="Your GSTIN is missing or not valid" actions={<Link className="btn-ghost" href="/app/settings#business">Open Settings</Link>}>Invoices cannot be issued until it is corrected.</Notice>}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="space-y-6">
              <Panel title="Sales by day"><div className="p-5"><DayBars days={days} /></div></Panel>
              <Panel title="Invoices">
                <Table head={["Invoice", "Buyer", "Date", "Total", "Still due", ""]} right={[3, 4]} empty="No invoices yet." rows={invoices.map((i) => {
                  const left = i.totalMinor - i.payments.reduce((a, p) => a + p.amountMinor, 0);
                  return [<Link key="n" href={`/app/invoices/${i.id}`} className="num font-medium hover:underline">{i.number}</Link>, i.buyerName, fmtDate(i.invoiceDate), fmtMoney(i.totalMinor), i.status === "cancelled" ? "" : fmtMoney(left), i.status === "cancelled" ? <Pill key="s" tone="plain">Cancelled</Pill> : left === 0 ? <Pill key="s" tone="ok">Paid</Pill> : isOverdue(i.dueDate) ? <Pill key="s" tone="danger">Overdue</Pill> : <Pill key="s" tone="info">Due {fmtDate(i.dueDate)}</Pill>];
                })} />
              </Panel>
            </div>
            <Panel title="New GST invoice" className="h-fit">
              {!chosen ? (
                <form className="space-y-3 p-5">
                  <input type="hidden" name="tab" value="invoices" />
                  <Pick label="Order to invoice" name="order" options={toBill.map((o) => ({ value: o.id, label: `${o.number} ${o.buyerName ?? ""}, ${o.left} pcs left` }))} empty={toBill.length ? undefined : "Every approved order is invoiced"} />
                  <button className="btn" disabled={!toBill.length}>Continue</button>
                </form>
              ) : (
                <ActionForm key={chosen.id} action={createInvoice} submit="Issue invoice" pending="Issuing…" confirm="Issue this invoice? Its number cannot be reused.">
                  <input type="hidden" name="saleOrderId" value={chosen.id} />
                  <p className="text-sm sm:col-span-2"><span className="num font-medium">{chosen.number}</span> {chosen.styleName}<span className="block text-muted">{chosen.buyer?.name ?? chosen.buyerName}{chosen.buyer?.gstin ? `, ${chosen.buyer.gstin}` : ", no GSTIN saved"}</span></p>
                  <Field label="Pieces" name="qty" type="number" defaultValue={chosen.left} max={chosen.left} required />
                  <Field label="Price per piece, ₹" name="rate" type="number" defaultValue={fromMinor(chosen.unitPriceMinor) ?? ""} required />
                  <Field label="HSN code" name="hsn" defaultValue={chosen.style?.hsn ?? ""} required maxLength={8} inputMode="numeric" />
                  <Pick label="GST rate" name="gstPct" options={[0, 5, 12, 18, 28, 40].map((r) => ({ value: String(r), label: `${r}%` }))} empty="Choose" required hint="Confirm the current rate with your accountant" />
                  <Pick label="Place of supply" name="placeOfSupply" options={Object.entries(GST_STATES).map(([value, l]) => ({ value, label: `${value} ${l}` }))} empty="Choose" defaultValue={stateOf(chosen.buyer?.gstin) ?? ""} required />
                  <Field label="Invoice date" name="invoiceDate" type="date" defaultValue={indiaDay()} max={indiaDay()} />
                </ActionForm>
              )}
            </Panel>
          </div>
        </>
      )}

      {tab === "bills" && (
        <Panel title="Unpaid supplier bills">
          <Table head={["Supplier", "Bill", "PO", "Date", "Due", "Total", "Still due", "Check"]} right={[5, 6]} empty="No unpaid bills. Bills are added at Gate entry." rows={bills.map((b) => [b.supplier, <span key="n" className="num">{b.number}</span>, b.po?.number, fmtDate(b.billDate), <span key="d" className={isOverdue(b.dueDate) ? "text-danger" : ""}>{fmtDate(b.dueDate)}</span>, fmtMoney(b.total), fmtMoney(b.balance), b.flag ? <span key="f" className="text-danger">{b.flag}</span> : ""])} />
        </Panel>
      )}

      {tab === "payments" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Panel title="Payments" className="h-fit">
            <Table head={["Date", "Who", "Against", "How", "In", "Out"]} right={[4, 5]} empty="No payments recorded." rows={payments.map((p) => [fmtDate(p.paidAt), p.invoice?.buyerName ?? p.bill?.supplier, p.invoice?.number ?? p.bill?.number, `${p.mode}${p.reference ? ` ${p.reference}` : ""}`, p.direction === "in" ? fmtMoney(p.amountMinor) : "", p.direction === "out" ? fmtMoney(p.amountMinor) : ""])} />
          </Panel>
          <Panel title="Record a payment" className="h-fit">
            <ActionForm action={recordPayment} submit="Record">
              <Pick label="Against" name="against" wide required empty="Choose" options={[...due.map((i) => ({ value: `inv:${i.id}`, label: `From ${i.buyerName}: ${i.number}, ${fmtMoney(i.balance)}` })), ...bills.map((b) => ({ value: `bill:${b.id}`, label: `To ${b.supplier}: ${b.number}, ${fmtMoney(b.balance)}` }))]} />
              <Field label="Amount, ₹" name="amount" type="number" required />
              <Field label="Date" name="paidAt" type="date" defaultValue={indiaDay()} />
              <Pick label="How" name="mode" options={["bank", "upi", "cash", "cheque"].map((value) => ({ value, label: value === "upi" ? "UPI" : value[0].toUpperCase() + value.slice(1) }))} />
              <Field label="Reference" name="reference" />
            </ActionForm>
          </Panel>
        </div>
      )}

      {tab === "expenses" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Panel title="Expenses" className="h-fit"><Table head={["Date", "What", "By", "Amount"]} right={[3]} empty="No expenses yet. The team can also send “expense 500 tea” on WhatsApp." rows={expenses.map((e) => [fmtDate(e.spentAt), `${e.category}${e.note ? `: ${e.note}` : ""}`, e.byName, fmtMoney(e.amountMinor)])} /></Panel>
          <Panel title="Add an expense" className="h-fit">
            <ActionForm action={addExpense} submit="Add">
              <Pick label="Category" name="category" options={["Factory", "Power", "Transport", "Repairs", "Rent", "Office", "Other"].map((v) => ({ value: v, label: v }))} />
              <Field label="Amount, ₹" name="amount" type="number" required />
              <Field label="Date" name="spentAt" type="date" defaultValue={indiaDay()} />
              <Field label="Note" name="note" />
            </ActionForm>
          </Panel>
        </div>
      )}

      {tab === "gst" && (
        <div className="space-y-6">
          <form className="flex flex-wrap items-end gap-3"><input type="hidden" name="tab" value="gst" /><label><span className="label">Month</span><input type="month" name="month" defaultValue={month} className="input num" /></label><button className="btn-ghost">Show</button></form>
          <Panel title="Working summary for GSTR-3B">
            <Table head={["", "Before GST", "CGST", "SGST", "IGST"]} right={[1, 2, 3, 4]} empty="" rows={[["Sales in the month", fmtMoney(gst.taxable), fmtMoney(net("cgst")), fmtMoney(net("sgst")), fmtMoney(net("igst"))]]} />
            <p className="px-5 pb-5 text-sm">Tax on sales {fmtMoney(gst.cgst + gst.sgst + gst.igst)}. GST on supplier bills entered {fmtMoney(gst.itc)}, on purchases of {fmtMoney(gst.purchases)}. Claimable credit depends on GSTR-2B, so match it there before filing.</p>
          </Panel>
          <Panel title="Files for your accountant">
            <ul className="divide-y divide-line text-sm">
              {[["gstr1", "GSTR-1 invoice list"], ["hsn", "HSN summary"], ["purchases", "Purchase register"], ["itc04", "ITC-04 job work list"]].map(([k, l]) => <li key={k} className="flex items-center justify-between px-5 py-3"><span>{l}</span><a className="btn-sm" href={`/api/export/report?name=${k}&month=${month}`}>Download CSV</a></li>)}
            </ul>
          </Panel>
        </div>
      )}
    </>
  );
}

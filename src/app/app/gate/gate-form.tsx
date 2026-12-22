"use client";

import { useState, useTransition } from "react";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, type Option } from "@/components/fields";
import { receiveGoods, scanBill } from "../factory-actions";

type Po = { id: string; label: string; unit: string; rate: number | null; left: number };
const BLANK = { poId: "", received: "", rejected: "", billNumber: "", billDate: "", rate: "", taxable: "", gst: "", supplierGstin: "", vehicle: "" };

export function GateForm({ pos, stores, initialPo, today, tolerance }: { pos: Po[]; stores: Option[]; initialPo: string; today: string; tolerance: number }) {
  const [v, setV] = useState({ ...BLANK, poId: pos.some((p) => p.id === initialPo) ? initialPo : "" });
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [scanning, start] = useTransition();
  const set = (k: keyof typeof BLANK) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const po = pos.find((p) => p.id === v.poId);
  const rate = Number(v.rate);
  const got = Number(v.received);
  // Shown before saving, so the guard can stop the truck.
  const warnings = [
    po?.rate != null && rate > po.rate * (1 + tolerance / 100) && `The bill rate ₹${rate} is above the PO rate ₹${po.rate}.`,
    po && got > po.left * 1.02 && `Only ${po.left} ${po.unit} is still due on this PO.`,
  ].filter(Boolean);

  function scan(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    start(async () => {
      const r = await scanBill(f);
      if (r.fields) setV((x) => ({ ...x, ...Object.fromEntries(Object.entries(r.fields!).filter(([, val]) => val)) }));
      setNote({ text: r.error ?? r.note ?? "", bad: !!r.error });
    });
  }

  return (
    <section className="panel">
      <form onSubmit={scan} className="flex flex-wrap items-end gap-3 border-b border-line p-5">
        <label className="min-w-0 flex-1">
          <span className="label">Photo of the supplier bill (optional)</span>
          <input type="file" name="file" accept="image/png,image/jpeg,image/webp,application/pdf" className="input" required />
        </label>
        <button className="btn-ghost" disabled={scanning}>{scanning ? "Reading…" : "Fill from the bill"}</button>
        {note && <p role="status" className={`w-full text-sm ${note.bad ? "text-warn" : "text-ok"}`}>{note.text}</p>}
      </form>
      <ActionForm action={async (f) => { const r = await receiveGoods(f); if (r?.ok) { setV(BLANK); setNote(null); } return r; }} submit="Save gate entry" className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
        <Pick label="Purchase order" name="poId" empty={pos.length ? "Choose one" : "No purchase orders are open"} options={pos.map((p) => ({ value: p.id, label: p.label }))} value={v.poId} onChange={set("poId")} required wide />
        <Field label={`Received${po ? `, ${po.unit} (${po.left} due)` : ""}`} name="received" type="number" value={v.received} onChange={set("received")} required />
        <Field label="Rejected at the gate" name="rejected" type="number" value={v.rejected} onChange={set("rejected")} />
        <Field label="Supplier's roll or dye lot" name="batch" hint="Empty: the GRN number is used" />
        <Field label="Shade" name="shade" />
        <Field label="Shrinkage, %" name="shrinkagePct" type="number" />
        <Field label="Measured GSM" name="gsm" type="number" />
        <Field label="Vehicle" name="vehicle" value={v.vehicle} onChange={set("vehicle")} />
        <Pick label="Put into" name="storeId" options={stores} empty={stores.length ? undefined : "Main store"} />
        <Field label="Inspection note" name="qcNote" wide />
        <Field label="Bill number" name="billNumber" value={v.billNumber} onChange={set("billNumber")} hint="Leave empty if the bill comes later" />
        <Field label="Bill date" name="billDate" type="date" max={today} value={v.billDate} onChange={set("billDate")} />
        <Field label="Bill rate, ₹ per unit" name="rate" type="number" value={v.rate} onChange={set("rate")} />
        <Field label="Value before GST, ₹" name="taxable" type="number" value={v.taxable} onChange={set("taxable")} hint="Empty: rate × received" />
        <Field label="GST on the bill, ₹" name="gst" type="number" value={v.gst} onChange={set("gst")} />
        <Field label="Supplier GSTIN" name="supplierGstin" value={v.supplierGstin} onChange={set("supplierGstin")} maxLength={15} />
        <Field label="Pay by" name="dueDate" type="date" hint="Empty: 30 days" />
        <label className="flex items-center gap-2 self-center text-sm"><input type="checkbox" name="complete" value="1" className="h-4 w-4" />Close this PO, nothing more is coming</label>
        {warnings.length > 0 && <div role="alert" className="rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger sm:col-span-full">{warnings.join(" ")} You can still save; the bill will wait for approval.</div>}
      </ActionForm>
    </section>
  );
}

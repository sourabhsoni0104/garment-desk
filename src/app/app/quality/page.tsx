import Link from "next/link";
import { canApprove } from "@/lib/auth";
import { db } from "@/lib/db";
import { timeAgo } from "@/lib/format";
import { openModule } from "@/lib/gate";
import { aqlPlan } from "@/lib/planning";
import { ActionForm } from "@/components/action-form";
import { Field, Pick, Pill, qty, Table, words } from "@/components/fields";
import { PageHeader, Panel, Stat, StatBar } from "@/components/ui";
import { addCheck, releaseLot } from "../factory-actions";
import { STAGE_OPTIONS } from "../stock/options";

export const metadata = { title: "Quality" };

export default async function Quality() {
  const user = await openModule("quality");
  const f = user.factoryId;
  const [checks, lots] = await Promise.all([
    db.qcCheck.findMany({ where: { factoryId: f, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, include: { lot: true }, orderBy: { createdAt: "desc" } }),
    db.lot.findMany({ where: { factoryId: f, stage: { not: "dispatched" } }, include: { saleOrder: { select: { styleName: true } } }, orderBy: { createdAt: "asc" } }),
  ]);
  const checked = checks.reduce((a, c) => a + c.checked, 0);
  const rejected = checks.reduce((a, c) => a + c.rejected, 0);
  const defects = new Map<string, number>();
  for (const c of checks) for (const d of JSON.parse(c.defects) as string[]) defects.set(d, (defects.get(d) ?? 0) + 1);
  const held = lots.filter((l) => l.onHold);
  return (
    <>
      <PageHeader title="Quality" subtitle={`A lot goes on hold when more than ${user.factory.qcMaxRejectPct}% is rejected along the way, or when the final check fails AQL 2.5.`} />
      <StatBar>
        <Stat label="Rejected, last 30 days" value={checked ? `${((rejected / checked) * 100).toFixed(1)}%` : "No checks"} hint={checked ? `${qty(rejected)} of ${qty(checked)}` : undefined} />
        <Stat label="Sent for rework" value={qty(checks.reduce((a, c) => a + c.rework, 0))} />
        <Stat label="Checks failed" value={checks.filter((c) => c.result === "fail").length} />
        <Stat label="Lots on hold" value={held.length} />
      </StatBar>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          {held.length > 0 && (
            <Panel title="On hold">
              <ul className="divide-y divide-line">
                {held.map((l) => (
                  <li key={l.id} className="px-5 py-4">
                    <Link href={`/app/lots/${l.id}`} className="text-sm font-medium hover:underline"><span className="num">{l.number}</span> {l.saleOrder.styleName}</Link>
                    {canApprove(user) && <ActionForm action={releaseLot.bind(null, l.id)} submit="Release" className="mt-2 flex flex-wrap items-end gap-3" buttonClass="btn-ghost"><div className="min-w-0 flex-1"><Field label="What was done to fix it" name="why" required /></div></ActionForm>}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          <Panel title="Checks"><Table head={["Lot", "Stage", "Checked", "Rejected", "Rework", "Faults", "Result", "When"]} right={[2, 3, 4]} empty="No checks in the last 30 days." rows={checks.slice(0, 60).map((c) => [<Link key="l" href={`/app/lots/${c.lotId}`} className="num hover:underline">{c.lot.number}</Link>, words(c.stage), qty(c.checked), qty(c.rejected), qty(c.rework), (JSON.parse(c.defects) as string[]).join(", "), <Pill key="r" tone={c.result === "pass" ? "ok" : "danger"}>{words(c.result)}</Pill>, timeAgo(c.createdAt)])} /></Panel>
          <Panel title="Sample size for the final check (AQL 2.5, normal, level II)"><Table head={["Lot", "Pieces", "Check at least", "Passes with up to"]} right={[1, 2, 3]} empty="No open lots." rows={lots.map((l) => { const p = aqlPlan(l.targetQty); return [<span key="n" className="num">{l.number}</span>, qty(l.targetQty), p.sample, `${p.accept} faulty`]; })} /></Panel>
        </div>
        <div className="space-y-6">
          <Panel title="Record a check">
            {lots.length === 0 ? <p className="p-5 text-sm text-muted">No open lots.</p> : (
              <ActionForm action={addCheck} submit="Save check">
                <Pick label="Lot" name="lotId" options={lots.map((l) => ({ value: l.id, label: `${l.number} ${l.saleOrder.styleName}` }))} wide />
                <Pick label="After" name="stage" options={[...STAGE_OPTIONS, { value: "final", label: "Final inspection" }]} defaultValue="stitching" />
                <Field label="Checked" name="checked" type="number" required />
                <Field label="Rejected" name="rejected" type="number" />
                <Field label="Can be reworked" name="rework" type="number" />
                <Field label="Faults, separated by commas" name="defects" placeholder="open seam, stain, shade" list="faults" wide />
                <datalist id="faults">{["Open seam", "Skipped stitch", "Stain", "Shade variation", "Wrong measurement", "Loose thread", "Hole", "Wrong label"].map((d) => <option key={d} value={d} />)}</datalist>
                <Field label="Note" name="note" wide />
              </ActionForm>
            )}
          </Panel>
          {defects.size > 0 && <Panel title="Most common faults"><ul className="p-5 text-sm">{[...defects].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([d, c]) => <li key={d} className="flex justify-between py-1"><span>{d}</span><span className="num text-muted">{c} check{c === 1 ? "" : "s"}</span></li>)}</ul></Panel>}
        </div>
      </div>
    </>
  );
}

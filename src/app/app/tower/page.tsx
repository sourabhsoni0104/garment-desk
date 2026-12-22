import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { indiaDay } from "@/lib/gst";
import { dayRange } from "@/lib/insights";
import { STAGES } from "@/lib/production";
import { Pill, qty, Table, words } from "@/components/fields";
import { PageHeader, Panel, Stat, StatBar } from "@/components/ui";

const STAGE_TONE = { cutting: "bg-stage-1", stitching: "bg-stage-2", finishing: "bg-stage-3", packing: "bg-stage-4" };

export const metadata = { title: "Control tower" };

export default async function Tower() {
  const user = await requireUser();
  const f = user.factoryId;
  const today = indiaDay();
  const { start } = dayRange(today);
  const [lots, logs, checks, down] = await Promise.all([
    db.lot.findMany({ where: { factoryId: f, stage: { not: "dispatched" } }, include: { saleOrder: true }, orderBy: { createdAt: "asc" } }),
    db.productionLog.groupBy({ by: ["stage"], where: { lot: { factoryId: f }, createdAt: { gte: start } }, _sum: { qty: true } }),
    db.qcCheck.findMany({ where: { factoryId: f, createdAt: { gte: start } }, include: { lot: true } }),
    db.downtime.findMany({ where: { factoryId: f, day: today }, include: { workCenter: true } }),
  ]);
  const out = (s: string) => logs.find((l) => l.stage === s)?._sum.qty ?? 0;
  // Pieces sitting between one stage and the next.
  const waiting = {
    cutting: lots.reduce((a, l) => a + l.targetQty - l.cut, 0),
    stitching: lots.reduce((a, l) => a + Math.max(0, l.cut - l.stitched), 0),
    finishing: lots.reduce((a, l) => a + Math.max(0, l.stitched - l.finished), 0),
    packing: lots.reduce((a, l) => a + Math.max(0, l.finished - l.packed), 0),
  };
  const most = Math.max(...Object.values(waiting), 1);
  const plants = [...new Set(lots.map((l) => l.plant ?? "Not set"))];
  return (
    <>
      <PageHeader title="Control tower" subtitle={`The floor right now, and today so far (${fmtDate(today)}).`} />
      <StatBar>
        <Stat label="Open lots" value={lots.length} hint={lots.some((l) => l.onHold) ? `${lots.filter((l) => l.onHold).length} on hold` : undefined} />
        <Stat label="Packed today" value={qty(out("packing"))} />
        <Stat label="Rejected today" value={qty(checks.reduce((a, c) => a + c.rejected, 0))} hint={`of ${qty(checks.reduce((a, c) => a + c.checked, 0))} checked`} />
        <Stat label="Minutes lost today" value={qty(down.reduce((a, d) => a + d.minutes, 0))} />
      </StatBar>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title="Waiting at each stage">
          <ul className="space-y-4 p-5">
            {STAGES.map((s) => (
              <li key={s} className="text-sm">
                <div className="mb-1 flex justify-between"><span>{words(s)}</span><span className="num"><b className="font-medium">{qty(waiting[s])}</b> <span className="text-muted">waiting, {qty(out(s))} done today</span></span></div>
                <div className="h-3.5 overflow-hidden rounded-full bg-raised"><div className={`h-full rounded-r-[4px] ${STAGE_TONE[s]}`} style={{ width: `${(waiting[s] / most) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Stopped today"><Table head={["Where", "Reason", "Minutes"]} right={[2]} empty="No stoppages today." rows={down.map((d) => [d.workCenter.name, d.reason, d.minutes])} /></Panel>
      </div>
      {(plants.length > 1 || plants[0] !== "Not set") && (
        <Panel title="By plant" className="mt-6">
          <Table head={["Plant", "Lots", "Pieces to make", "Packed", "On hold"]} right={[1, 2, 3, 4]} empty="" rows={plants.map((p) => { const mine = lots.filter((l) => (l.plant ?? "Not set") === p); return [p, mine.length, qty(mine.reduce((a, l) => a + l.targetQty, 0)), qty(mine.reduce((a, l) => a + l.packed, 0)), mine.filter((l) => l.onHold).length]; })} />
        </Panel>
      )}
      <Panel title="Lots" className="mt-6">
        <Table head={["Lot", "Style", "Now at", "Cut", "Stitched", "Finished", "Packed", "Target", "Ships"]} right={[3, 4, 5, 6, 7]} empty="No open lots." rows={lots.map((l) => [<Link key="n" href={`/app/lots/${l.id}`} className="num font-medium hover:underline">{l.number}</Link>, l.saleOrder.styleName, l.onHold ? <Pill key="h" tone="danger">On hold</Pill> : words(l.stage), qty(l.cut), qty(l.stitched), qty(l.finished), qty(l.packed), qty(l.targetQty), fmtDate(l.saleOrder.shipDate)])} />
      </Panel>
    </>
  );
}

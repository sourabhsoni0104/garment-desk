import Link from "next/link";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { canApprove, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { hasFeature } from "@/lib/features";
import { fmtDate, timeAgo } from "@/lib/format";
import { STAGES } from "@/lib/production";
import { ActionForm, PrintButton } from "@/components/action-form";
import { Field, Pick, Pill, qty, Table, words } from "@/components/fields";
import { Crumbs, Notice, PageHeader, Panel, ProgressBar } from "@/components/ui";
import { countForWorker, setLotPlant } from "../../factory-actions";
import { STAGE_OPTIONS } from "../../stock/options";

const STAGE_TONE = { cutting: "bg-stage-1", stitching: "bg-stage-2", finishing: "bg-stage-3", packing: "bg-stage-4" };

export const metadata = { title: "Lot" };

/** Everything known about one lot: progress, the exact material batches in it, checks and who worked on it. */
export default async function LotPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const f = user.factoryId;
  const lot = await db.lot.findFirst({
    where: { id, factoryId: f },
    include: { saleOrder: { include: { shipments: true } }, logs: { orderBy: { createdAt: "desc" }, take: 40 }, jobCards: { include: { workCenter: true }, orderBy: { startDay: "asc" } }, qcChecks: { orderBy: { createdAt: "desc" } }, jobWork: true, stockMoves: { include: { item: true }, orderBy: { createdAt: "asc" } } },
  });
  if (!lot) notFound();
  const workers = hasFeature(user.factory, "people") ? await db.worker.findMany({ where: { factoryId: f, active: true }, orderBy: { name: "asc" } }) : [];
  const h = await headers();
  const base = process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_SITE_URL?.startsWith("http") ? process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "") : `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const qr = await QRCode.toDataURL(`${base}/app/lots/${lot.id}`, { margin: 1, width: 360 });

  const used = new Map<string, { name: string; unit: string; batch: string | null; qty: number }>();
  for (const m of lot.stockMoves.filter((x) => x.kind === "issue" || x.kind === "return")) {
    const k = `${m.itemId}|${m.batch}`;
    used.set(k, { name: m.item.name, unit: m.item.unit, batch: m.batch, qty: (used.get(k)?.qty ?? 0) - m.qty });
  }
  const done = { cutting: lot.cut, stitching: lot.stitched, finishing: lot.finished, packing: lot.packed };

  return (
    <>
      <div className="print:hidden">
        <Crumbs items={[{ href: "/app/floor", label: "Shop floor" }, { label: lot.number }]} />
        <PageHeader title={`${lot.number} ${lot.saleOrder.styleName}`} subtitle={`${qty(lot.targetQty)} pieces for ${lot.saleOrder.buyerName ?? "no buyer"}, ships ${fmtDate(lot.saleOrder.shipDate)}.`}><Link className="btn-ghost" href={`/app/orders/${lot.saleOrderId}`}>Open {lot.saleOrder.number}</Link></PageHeader>
        {lot.onHold && <Notice tone="danger" title="On hold after a failed check" actions={<Link className="btn-ghost" href="/app/quality">Open Quality</Link>}>It cannot be dispatched until an owner or manager releases it.</Notice>}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px] print:block">
        <div className="space-y-6 print:hidden">
          <Panel title="Progress">
            <div className="space-y-3 p-5">{STAGES.map((s) => <div key={s} className="grid grid-cols-[90px_1fr_110px] items-center gap-3 text-sm"><span>{words(s)}</span><ProgressBar value={done[s]} max={lot.targetQty} tone={STAGE_TONE[s]} /><span className="num text-right text-xs text-muted">{qty(done[s])} / {qty(lot.targetQty)}</span></div>)}</div>
          </Panel>
          <Panel title="Material used"><Table head={["Material", "Batch", "Quantity"]} right={[2]} empty="Nothing issued to this lot yet. Issue material from Stock." rows={[...used.values()].filter((u) => u.qty > 0).map((u) => [u.name, u.batch ? <Link key="b" className="num hover:underline" href={`/app/trace?q=${encodeURIComponent(u.batch)}`}>{u.batch}</Link> : "None", `${qty(u.qty)} ${u.unit}`])} /></Panel>
          <Panel title="Quality checks"><Table head={["Stage", "Checked", "Rejected", "Result", "By", "When"]} right={[1, 2]} empty="No checks yet." rows={lot.qcChecks.map((c) => [words(c.stage), qty(c.checked), qty(c.rejected), <Pill key="r" tone={c.result === "pass" ? "ok" : "danger"}>{words(c.result)}</Pill>, c.byName, timeAgo(c.createdAt)])} /></Panel>
          {lot.jobCards.length > 0 && <Panel title="Job cards"><Table head={["Card", "Stage", "Where", "Dates", "Done"]} right={[4]} empty="" rows={lot.jobCards.map((c) => [<span key="n" className="num">{c.number}</span>, words(c.stage), c.workCenter.name, `${fmtDate(c.startDay)} to ${fmtDate(c.endDay)}`, `${qty(c.done)} / ${qty(c.qty)}`])} /></Panel>}
          {lot.jobWork.length > 0 && <Panel title="Sent outside"><Table head={["Challan", "Process", "Job worker", "Sent", "Back"]} right={[3, 4]} empty="" rows={lot.jobWork.map((j) => [<Link key="n" className="num hover:underline" href={`/app/jobwork/${j.id}`}>{j.number}</Link>, j.process, j.vendor, qty(j.qtySent), qty(j.qtyBack)])} /></Panel>}
          <Panel title="Counts"><Table head={["When", "Who", "Stage", "Pieces", "From"]} right={[3]} empty="No counts yet." rows={lot.logs.map((l) => [timeAgo(l.createdAt), l.byName, words(l.stage), `+${qty(l.qty)}`, l.source === "whatsapp" ? "WhatsApp" : "App"])} /></Panel>
        </div>
        <div className="space-y-6">
          <section className="panel p-5 text-center print:border-0">
            <img src={qr} alt={`QR code that opens ${lot.number}`} width={180} height={180} className="mx-auto" />
            <p className="num mt-2 text-lg font-semibold">{lot.number}</p>
            <p className="text-sm">{lot.saleOrder.styleName}, {qty(lot.targetQty)} pcs</p>
            <p className="mb-3 text-xs text-muted">Pin this to the bundle. Scanning it with a phone opens this page.</p>
            <PrintButton />
          </section>
          {workers.length > 0 && lot.stage !== "dispatched" && (
            <div className="print:hidden"><Panel title="Count pieces for a worker">
              <ActionForm action={countForWorker} submit="Add">
                <input type="hidden" name="lotId" value={lot.id} />
                <Pick label="Worker" name="workerId" options={workers.map((w) => ({ value: w.id, label: w.name }))} wide />
                <Pick label="Stage" name="stage" options={STAGE_OPTIONS} defaultValue={STAGES.includes(lot.stage as never) ? lot.stage : "packing"} />
                <Field label="Pieces" name="qty" type="number" inputMode="numeric" required />
              </ActionForm>
            </Panel></div>
          )}
          {canApprove(user) && <div className="print:hidden"><Panel title="Plant"><ActionForm action={setLotPlant.bind(null, lot.id)} submit="Save" keep buttonClass="btn-ghost"><Field label="Made at" name="plant" defaultValue={lot.plant ?? ""} placeholder="Unit 1" wide /></ActionForm></Panel></div>}
        </div>
      </div>
    </>
  );
}

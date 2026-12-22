import Link from "next/link";
import { canApprove } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtMoney } from "@/lib/format";
import { openModule } from "@/lib/gate";
import { costPerPiece } from "@/lib/planning";
import { ActionForm } from "@/components/action-form";
import { Field, Pill, Table } from "@/components/fields";
import { PageHeader, Panel } from "@/components/ui";
import { saveStyle } from "../factory-actions";

export const metadata = { title: "Styles" };

export default async function Styles() {
  const user = await openModule("materials");
  const styles = await db.style.findMany({ where: { factoryId: user.factoryId }, include: { bom: { include: { item: true } }, _count: { select: { saleOrders: true } } }, orderBy: { createdAt: "desc" } });
  const approver = canApprove(user);
  return (
    <>
      <PageHeader title="Styles and BOM" subtitle="What each garment is made of and what it costs. Material planning works from this." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title="All styles" className="h-fit">
          <Table
            head={["Style", "Garment", "Materials", "Orders", ...(approver ? ["Cost", "Suggested price"] : [])]}
            right={[2, 3, 4, 5]}
            empty="No styles yet. Approving an order makes one from standard norms, or add your own."
            rows={styles.map((s) => {
              const c = costPerPiece(s.bom.map((b) => ({ ...b, rateMinor: b.item.rateMinor })), s.labourMinor, s.overheadMinor, s.marginPct);
              return [
                <Link key="n" href={`/app/styles/${s.id}`} className="block hover:underline"><span className="font-medium">{s.name}</span><span className="num block text-xs text-muted">{s.code}</span></Link>,
                s.garmentType, s.bom.length, s._count.saleOrders,
                ...(approver ? (c.missingRates || !s.bom.length ? [<Pill key="c" tone="warn">Rates missing</Pill>, ""] : [fmtMoney(c.cost), fmtMoney(c.price)]) : []),
              ];
            })}
          />
        </Panel>
        <Panel title="Add a style" className="h-fit">
          <ActionForm action={saveStyle} submit="Add style">
            <Field label="Style name" name="name" required wide />
            <Field label="Code" name="code" hint="Leave empty to number it" />
            <Field label="Garment type" name="garmentType" placeholder="shirt" />
          </ActionForm>
        </Panel>
      </div>
    </>
  );
}

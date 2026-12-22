"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { hasFeature } from "@/lib/features";
import { updateFromMill } from "@/lib/inbound";
import { type ActionResult, oneOf, optDate, optStr, result, str, UserError } from "@/lib/input";
import { rateLimit, requestMeta } from "@/lib/security";

/** A mill updating one of its own orders from its private link. The link is the only credential, so it can do nothing else. */
export async function supplierUpdate(token: string, form: FormData): Promise<ActionResult> {
  const { ip } = await requestMeta();
  return result(async () => {
    if (!(await rateLimit(`portal:${ip}`, 30, 600)).ok) throw new UserError("Too many updates. Try again in a few minutes.");
    const mill = /^[\w-]{40,60}$/.test(token) ? await db.mill.findUnique({ where: { portalToken: token }, include: { factory: true } }) : null;
    if (!mill || !hasFeature(mill.factory, "whatsapp")) throw new UserError("This link no longer works. Ask for a new one.");
    const po = await db.purchaseOrder.findFirst({ where: { id: str(form, "poId", 40), millId: mill.id, factoryId: mill.factoryId, status: { in: ["sent", "part_received"] } } });
    if (!po) throw new UserError("That order is closed.");
    const status = oneOf(form, "status", ["confirmed", "in_progress", "dispatched", "rejected"] as const);
    await updateFromMill(mill.factoryId, po.id, mill.name, status, optDate(form, "date")?.toISOString().slice(0, 10) ?? null, optStr(form, "note", 300));
    revalidatePath(`/v/${token}`);
    return "Thank you, saved.";
  });
}

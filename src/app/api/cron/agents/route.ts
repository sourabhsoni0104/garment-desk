import { NextRequest, NextResponse } from "next/server";
import { runAgents } from "@/lib/agents";
import { cronAllowed } from "@/lib/cron";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Every morning: let the agents look at the books and write suggestions. They act on nothing. */
export async function GET(req: NextRequest) {
  if (!cronAllowed(req)) return new NextResponse("Unauthorized", { status: 401 });
  let suggestions = 0;
  for (const f of await db.factory.findMany({ select: { id: true } })) {
    try {
      suggestions += await runAgents(f.id);
    } catch (err) {
      console.error("[agents]", f.id, err instanceof Error ? err.message : err);
    }
  }
  return NextResponse.json({ ok: true, suggestions });
}

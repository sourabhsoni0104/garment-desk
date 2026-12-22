import { NextRequest, NextResponse } from "next/server";
import { cronAllowed } from "@/lib/cron";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;

/**
 * Daily housekeeping (scheduled in vercel.json). Deletes data that has no reason to stay:
 * dead sessions, finished rate-limit windows, expired sign-in challenges and reset links,
 * and security-log entries older than a year. Business records and the audit log are never touched.
 *
 * Vercel Cron sends "Authorization: Bearer <CRON_SECRET>"; anything else is refused.
 */
export async function GET(req: NextRequest) {
  if (!cronAllowed(req)) return new NextResponse("Unauthorized", { status: 401 });

  const now = new Date();
  const [sessions, limits, challenges, resets, security] = await Promise.all([
    db.session.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date(now.getTime() - 7 * DAY) } }, { revokedAt: { lt: new Date(now.getTime() - 7 * DAY) } }] } }),
    db.rateLimit.deleteMany({ where: { resetAt: { lt: now } } }),
    db.loginChallenge.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.passwordReset.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - DAY) } } }),
    db.securityLog.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 365 * DAY) } } }),
  ]);
  const removed = { sessions: sessions.count, rateLimits: limits.count, challenges: challenges.count, resetLinks: resets.count, securityLog: security.count };
  console.log(JSON.stringify({ level: "info", event: "cron.cleanup", ...removed }));
  return NextResponse.json({ ok: true, removed });
}

import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { UserError } from "./input";
import { randomToken, rateLimit, requestMeta, sha256 } from "./security";
import { SESSION_ABSOLUTE_SECONDS, SESSION_COOKIE, SESSION_IDLE_SECONDS, sessionCookieOptions } from "./session";

const BCRYPT_COST = 12;
// Used to keep login timing the same whether or not the email exists (prevents account enumeration).
const DUMMY_HASH = bcrypt.hashSync("timing-equaliser-not-a-real-password", BCRYPT_COST);

/** One business per install: setup is open only until the first workspace exists (or ALLOW_SIGNUP=1). */
export async function signupOpen() {
  if (process.env.ALLOW_SIGNUP === "1") return true;
  return (await db.factory.count()) === 0;
}

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, BCRYPT_COST);
}

/** Compares in constant-ish time even when the user does not exist. */
export async function checkPassword(pw: string, hash: string | null | undefined) {
  const ok = await bcrypt.compare(pw, hash ?? DUMMY_HASH);
  return Boolean(hash) && ok;
}

/** Create a fresh server-side session (new random ID on every login: no session fixation). */
export async function startSession(userId: string) {
  const token = randomToken(32);
  const { ip, userAgent } = await requestMeta();
  await db.session.create({
    data: { tokenHash: sha256(token), userId, ip, userAgent, expiresAt: new Date(Date.now() + SESSION_ABSOLUTE_SECONDS * 1000) },
  });
  // Opportunistic cleanup of this user's dead sessions.
  await db.session.deleteMany({ where: { userId, OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { not: null } }] } });
  (await cookies()).set(SESSION_COOKIE, token, sessionCookieOptions);
}

/** Logout: revoke on the server, then clear the cookie. */
export async function endSession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.updateMany({ where: { tokenHash: sha256(token), revokedAt: null }, data: { revokedAt: new Date() } });
  jar.delete(SESSION_COOKIE);
}

/** Revoke every session of a user except (optionally) the current one. */
export async function revokeOtherSessions(userId: string, keepSessionId?: string) {
  await db.session.updateMany({
    where: { userId, revokedAt: null, ...(keepSessionId ? { NOT: { id: keepSessionId } } : {}) },
    data: { revokedAt: new Date() },
  });
}

/** Current session + user (with factory), or null. Enforces idle and absolute timeouts. Cached per request. */
export const getSession = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  const s = await db.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: { include: { factory: true } } } });
  if (!s || s.revokedAt) return null;
  const now = Date.now();
  if (s.expiresAt.getTime() <= now || s.lastSeenAt.getTime() + SESSION_IDLE_SECONDS * 1000 <= now) {
    await db.session.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
    return null;
  }
  // Touch at most every 5 minutes to keep writes low.
  if (now - s.lastSeenAt.getTime() > 5 * 60 * 1000) {
    await db.session.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
  }
  return { sessionId: s.id, user: s.user };
});

/** Returns the signed-in user (with factory) or null. */
export async function getUser() {
  return (await getSession())?.user ?? null;
}

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof getUser>>>;

/** For pages and server actions: redirects to /login when signed out. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getUser();
  if (!user) redirect("/login");
  return user;
}

/** Owners and managers can approve and issue documents; supervisors cannot. */
export function canApprove(user: { role: string }) {
  return user.role === "owner" || user.role === "manager";
}

export async function requireApprover() {
  const user = await requireUser();
  if (!canApprove(user)) throw new UserError("Only an owner or manager can do this.");
  return user;
}

/**
 * For server actions that change data: the signed-in user with the needed role,
 * plus a general limit of 120 changes a minute per person (stops runaway scripts and abuse).
 */
export async function actingUser(role: "any" | "approver" | "owner" = "any"): Promise<CurrentUser> {
  const user = role === "owner" ? await requireOwner() : role === "approver" ? await requireApprover() : await requireUser();
  const limit = await rateLimit(`act:${user.id}`, 120, 60);
  if (!limit.ok) throw new UserError("You’re doing that too fast. Wait a minute and try again.");
  return user;
}

export async function requireOwner() {
  const user = await requireUser();
  if (user.role !== "owner") throw new UserError("Only the workspace owner can do this.");
  return user;
}

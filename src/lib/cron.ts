import crypto from "node:crypto";

/** Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". Anything else, or no secret set, is refused. */
export function cronAllowed(req: { headers: Headers }) {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return !!secret && given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

import Link from "next/link";
import { db } from "@/lib/db";
import { sha256 } from "@/lib/security";
import { ResetForm } from "../auth-forms";

export const metadata = { title: "Choose a new password", referrer: "no-referrer" as const };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const token = String((await searchParams).token ?? "").slice(0, 100);
  const row = token ? await db.passwordReset.findUnique({ where: { tokenHash: sha256(token) }, select: { usedAt: true, expiresAt: true } }) : null;
  const valid = !!row && !row.usedAt && row.expiresAt > new Date();
  return (
    <>
      <h1 className="text-[34px] font-semibold leading-tight">Choose a new password</h1>
      {valid ? (
        <>
          <p className="mb-8 mt-2 text-[15px] text-muted">This link works once. After you save, sign in with the new password.</p>
          <ResetForm token={token} />
        </>
      ) : (
        <>
          <p className="mb-8 mt-2 text-[15px] text-muted">This link has expired or was already used.</p>
          <Link className="btn w-full" href="/forgot">Ask for a new link</Link>
        </>
      )}
    </>
  );
}

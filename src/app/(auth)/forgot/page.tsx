import Link from "next/link";
import { headers } from "next/headers";
import { emailConfigured } from "@/lib/email";
import { turnstileSiteKey } from "@/lib/security";
import { ForgotForm } from "../auth-forms";

export const metadata = { title: "Forgot password" };

export default async function ForgotPage() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      <h1 className="text-[34px] font-semibold leading-tight">Forgot your password?</h1>
      {emailConfigured() ? (
        <>
          <p className="mb-8 mt-2 text-[15px] text-muted">Enter your sign-in email and we’ll send a link to choose a new password.</p>
          <ForgotForm siteKey={turnstileSiteKey()} nonce={nonce} />
        </>
      ) : (
        <>
          <p className="mb-8 mt-2 text-[15px] text-muted">This workspace doesn’t send emails yet. Ask the owner to reset your password in Settings → Team.</p>
          <Link className="btn-ghost w-full" href="/login">Back to sign in</Link>
        </>
      )}
    </>
  );
}

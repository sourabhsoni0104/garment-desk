import { headers } from "next/headers";
import { signupOpen } from "@/lib/auth";
import { emailConfigured } from "@/lib/email";
import { turnstileSiteKey } from "@/lib/security";
import { LoginForm } from "../auth-forms";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; expired?: string; reset?: string }> }) {
  const { next, expired, reset } = await searchParams;
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      <h1 className="text-[34px] font-semibold leading-tight">Sign in</h1>
      <p className="mb-8 mt-2 text-[15px] text-muted">Orders, fabric and the shop floor in one book.</p>
      {expired && <p role="status" className="mb-4 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">That sign-in took too long or had too many wrong codes. Please sign in again.</p>}
      {reset && <p role="status" className="mb-4 rounded-lg bg-ok-bg px-3 py-2 text-sm text-ok">Your password is changed. Sign in with the new one.</p>}
      <LoginForm next={next} siteKey={turnstileSiteKey()} nonce={nonce} canSetUp={await signupOpen()} canReset={emailConfigured()} />
    </>
  );
}

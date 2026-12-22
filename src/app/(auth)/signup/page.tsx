import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signupOpen } from "@/lib/auth";
import { turnstileSiteKey } from "@/lib/security";
import { SignupForm } from "../auth-forms";

export const metadata = { title: "Set up" };

export default async function SignupPage() {
  // One business per install: once the workspace exists, new people are added by the owner in Settings.
  if (!(await signupOpen())) redirect("/login");
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      <h1 className="text-2xl font-bold">Set up your business</h1>
      <p className="mb-8 mt-2 text-[15px] text-muted">This runs once. You become the owner, and this page closes afterwards. Add your team later in Settings.</p>
      <SignupForm siteKey={turnstileSiteKey()} nonce={nonce} />
    </>
  );
}

import { redirect } from "next/navigation";
import { currentChallenge } from "@/lib/mfa";
import { VerifyForm } from "../../auth-forms";

export const metadata = { title: "Two-step sign-in" };

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  // Only reachable right after a correct password.
  if (!(await currentChallenge())) redirect("/login");
  return (
    <>
      <h1 className="text-[34px] font-semibold leading-tight">One more step</h1>
      <p className="mb-8 mt-2 text-[15px] text-muted">Your password was right. Enter the code from your authenticator app to finish signing in.</p>
      <VerifyForm next={next} />
    </>
  );
}

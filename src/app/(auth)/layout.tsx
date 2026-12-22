import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { Logo } from "@/components/ui";
import { Weave } from "@/components/weave";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Already signed in (and the account still exists): go straight to the app.
  if (await getUser()) redirect("/app");
  return (
    <div className="grid min-h-screen bg-surface max-lg:grid-rows-[144px_1fr] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="selvedge relative h-36 overflow-hidden bg-[#0c1036] lg:h-auto">
        <Weave className="absolute inset-0" />
      </div>
      <div className="flex flex-col px-6 py-8 sm:px-12 lg:px-16">
        <Logo className="text-[17px]" />
        <div className="m-auto w-full max-w-[380px] py-10">{children}</div>
        <p className="text-[13px] text-muted">Private. For our team only. <Link href="/privacy" className="underline underline-offset-2 hover:text-ink">Privacy and your data</Link></p>
      </div>
    </div>
  );
}

import Link from "next/link";
import { LogOut, Mic, Moon, Plus, Search, Sun } from "lucide-react";
import { canApprove, requireUser } from "@/lib/auth";
import { featuresOff } from "@/lib/features";
import { BRAND } from "@/lib/format";
import { encryptionReady } from "@/lib/crypto";
import { aiEnabled } from "@/lib/loom";
import { mfaEnabled } from "@/lib/mfa";
import { currentTheme } from "@/lib/theme";
import { LogoMark } from "@/components/ui";
import { MobileNav, NavLinks, SettingsLink } from "./nav";
import { logout } from "../(auth)/actions";
import { setTheme } from "../theme-actions";

// AI drafting can take up to a minute on long PO photos; give server actions room on serverless hosts.
export const maxDuration = 120;

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

/** Switches this device between the light and dark look. */
function ThemeSwitch({ theme }: { theme: "light" | "dark" }) {
  const next = theme === "dark" ? "light" : "dark";
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <form action={setTheme}>
      <input type="hidden" name="theme" value={next} />
      <button className="nav-link w-full">
        <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} aria-hidden="true" />
        {theme === "dark" ? "Light mode" : "Dark mode"}
      </button>
    </form>
  );
}

function Person({ name, ai }: { name: string; ai: boolean }) {
  return (
    <div className="mt-2 flex items-center gap-3 rounded-xl bg-raised px-3 py-2.5">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand text-xs font-semibold text-on-brand" aria-hidden="true">{initials(name)}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium leading-tight">{name}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ai ? "bg-ok" : "bg-warn"}`} aria-hidden="true" />
          {ai ? "AI is on" : "AI is off"}
        </span>
      </span>
      <form action={logout}>
        <button className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:text-ink" aria-label="Sign out" title="Sign out"><LogOut className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" /></button>
      </form>
    </div>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const theme = await currentTheme();
  const ai = aiEnabled();
  const off = featuresOff(user.factory);
  const approver = canApprove(user);
  return (
    <div className="min-h-screen print:block lg:grid lg:grid-cols-[256px_minmax(0,1fr)]">
      <aside className="denim selvedge sticky top-0 hidden h-screen flex-col pr-[5px] print:hidden lg:flex">
        <Link href="/app" className="flex min-w-0 items-center gap-3 px-5 pb-4 pt-5">
          <LogoMark className="h-9 w-9 shrink-0" />
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-semibold leading-tight tracking-tight">{user.factory.name}</span>
            <span className="block truncate text-xs text-muted">{BRAND}</span>
          </span>
        </Link>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6 [mask-image:linear-gradient(to_bottom,transparent,black_14px,black_calc(100%-28px),transparent)]">
          <NavLinks off={off} approver={approver} />
        </div>

        <div className="border-t border-line p-3">
          <SettingsLink />
          <ThemeSwitch theme={theme} />
          <Person name={user.name} ai={ai} />
        </div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-20 border-b border-line bg-page/85 backdrop-blur-md print:hidden">
          <div className="mx-auto flex w-full max-w-[1400px] items-center gap-3 px-4 py-2.5 sm:px-8 lg:h-[68px] lg:py-0">
            <Link href="/app" className="shrink-0 lg:hidden" aria-label="Dashboard"><LogoMark className="h-9 w-9" /></Link>
            <form action="/app/orders" className="relative min-w-0 flex-1 lg:max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={1.75} aria-hidden="true" />
              <input name="q" type="search" aria-label="Search orders" placeholder="Search orders by number, style or buyer" className="input pl-10" />
            </form>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <Link href="/app/voice" className="btn-ghost hidden sm:inline-flex">
                <Mic className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                Voice buy
              </Link>
              <Link href="/app/orders/new" className="btn max-sm:w-10 max-sm:px-0" aria-label="New order from message">
                <Plus className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
                <span className="hidden sm:inline">New order</span>
              </Link>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] px-4 pb-28 pt-6 sm:px-8 sm:pt-9 lg:pb-16 print:p-0">
          {/* People who can approve orders are asked to protect their account with a second step. */}
          {(user.role === "owner" || user.role === "manager") && !mfaEnabled(user) && encryptionReady() && (
            <p className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-warn/40 bg-warn-bg px-4 py-3 text-sm">
              <span>Your account can approve orders but is protected by a password only.</span>
              <Link href="/app/settings#two-step" className="font-medium underline">Turn on two-step sign-in</Link>
            </p>
          )}
          {children}
        </main>
      </div>

      <MobileNav off={off} approver={approver}>
        <ThemeSwitch theme={theme} />
        <Person name={user.name} ai={ai} />
      </MobileNav>
    </div>
  );
}

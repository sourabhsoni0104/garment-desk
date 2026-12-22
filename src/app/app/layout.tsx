import Link from "next/link";
import { Mic, Moon, Plus, Search, Sun } from "lucide-react";
import { canApprove, requireUser } from "@/lib/auth";
import { featuresOff } from "@/lib/features";
import { BRAND } from "@/lib/format";
import { encryptionReady } from "@/lib/crypto";
import { aiEnabled } from "@/lib/loom";
import { mfaEnabled } from "@/lib/mfa";
import { currentTheme } from "@/lib/theme";
import { LogoMark } from "@/components/ui";
import { NavLinks, SettingsLink } from "./nav";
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
function ThemeSwitch({ theme, compact = false }: { theme: "light" | "dark"; compact?: boolean }) {
  const next = theme === "dark" ? "light" : "dark";
  const Icon = theme === "dark" ? Sun : Moon;
  const label = theme === "dark" ? "Light mode" : "Dark mode";
  return (
    <form action={setTheme}>
      <input type="hidden" name="theme" value={next} />
      <button className={compact ? "grid h-10 w-10 place-items-center rounded-xl border border-line text-muted hover:bg-raised hover:text-ink" : "nav-link w-full"} aria-label={compact ? label : undefined}>
        <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} aria-hidden="true" />
        {!compact && label}
      </button>
    </form>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const theme = await currentTheme();
  const ai = aiEnabled();
  return (
    <div className="min-h-screen print:block lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="border-b print:hidden border-line bg-rail lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between gap-3 px-4 py-4 lg:px-6 lg:pb-2 lg:pt-6">
          <Link href="/app" className="flex min-w-0 items-center gap-3">
            <LogoMark className="h-8 w-8 shrink-0" />
            <span className="min-w-0">
              <span className="block truncate font-display text-base font-semibold leading-tight">{user.factory.name}</span>
              <span className="block truncate text-xs text-muted">{BRAND}</span>
            </span>
          </Link>
          <div className="lg:hidden">
            <ThemeSwitch theme={theme} compact />
          </div>
        </div>

        <div className="lg:flex-1 lg:overflow-y-auto">
          <NavLinks off={featuresOff(user.factory)} approver={canApprove(user)} />
        </div>

        <div className="hidden border-t border-line p-3 lg:block">
          <SettingsLink />
          <ThemeSwitch theme={theme} />
          <div className="mt-3 flex items-center gap-3 px-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-raised text-xs font-semibold text-muted" aria-hidden="true">
              {initials(user.name)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{user.name}</span>
              <span className="flex items-center gap-1.5 text-xs text-muted">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ai ? "bg-ok" : "bg-warn"}`} aria-hidden="true" />
                {ai ? "AI is on" : "AI is off"}
              </span>
            </span>
          </div>
          <form action={logout} className="mt-2 px-3">
            <button className="text-xs font-medium text-muted underline hover:text-ink">Sign out</button>
          </form>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="print:hidden sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-surface px-4 py-3 sm:px-8 lg:h-16 lg:py-0">
          <form action="/app/orders" className="relative min-w-0 flex-1 lg:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={1.75} aria-hidden="true" />
            <input name="q" type="search" aria-label="Search orders" placeholder="Search orders by number, style or buyer" className="input bg-page pl-9" />
          </form>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Link href="/app/voice" className="btn-ghost hidden sm:inline-flex">
              <Mic className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              Voice buy
            </Link>
            <Link href="/app/orders/new" className="btn">
              <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              <span className="hidden md:inline">New order from message</span>
              <span className="md:hidden">New order</span>
            </Link>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-8 sm:py-8">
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
    </div>
  );
}

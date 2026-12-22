"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { Bot, Boxes, Building2, CalendarCheck, CalendarRange, CheckCheck, ClipboardCheck, Factory, FileText, IndianRupee, LayoutDashboard, Menu, MessageCircle, MessageCircleQuestion, Mic, PackageSearch, RadioTower, Scissors, Settings, Shirt, ShoppingCart, TriangleAlert, Truck, UserCheck, Users, Warehouse, Waypoints, X, type LucideIcon } from "lucide-react";
import type { Feature } from "@/lib/features";

type Item = { href: string; label: string; icon: LucideIcon; feature?: Feature; approver?: boolean };

const GROUPS: { heading: string; items: Item[] }[] = [
  {
    heading: "Today",
    items: [
      { href: "/app", label: "Dashboard", icon: LayoutDashboard },
      { href: "/app/approvals", label: "Approvals", icon: CheckCheck, approver: true },
      { href: "/app/ask", label: "Ask", icon: MessageCircleQuestion },
      { href: "/app/agents", label: "Agents", icon: Bot, feature: "agents", approver: true },
      { href: "/app/inbox", label: "WhatsApp inbox", icon: MessageCircle },
    ],
  },
  {
    heading: "Sell",
    items: [
      { href: "/app/orders", label: "Orders", icon: FileText },
      { href: "/app/calendar", label: "Order calendar", icon: CalendarCheck, feature: "merchandising" },
      { href: "/app/shipments", label: "Dispatch", icon: Truck },
      { href: "/app/buyers", label: "Buyers", icon: Users },
    ],
  },
  {
    heading: "Buy",
    items: [
      { href: "/app/voice", label: "Voice and email buy", icon: Mic },
      { href: "/app/materials", label: "Materials needed", icon: PackageSearch, feature: "materials" },
      { href: "/app/purchase-orders", label: "Mill POs", icon: ShoppingCart },
      { href: "/app/gate", label: "Gate entry", icon: Warehouse, feature: "goodsIn" },
      { href: "/app/mills", label: "Mills", icon: Building2 },
    ],
  },
  {
    heading: "Make",
    items: [
      { href: "/app/tower", label: "Control tower", icon: RadioTower },
      { href: "/app/floor", label: "Shop floor", icon: Factory },
      { href: "/app/planning", label: "Planning board", icon: CalendarRange, feature: "planning" },
      { href: "/app/quality", label: "Quality", icon: ClipboardCheck, feature: "quality" },
      { href: "/app/jobwork", label: "Job work", icon: Scissors, feature: "jobwork" },
      { href: "/app/risk", label: "Risk review", icon: TriangleAlert },
    ],
  },
  {
    heading: "Records",
    items: [
      { href: "/app/stock", label: "Stock", icon: Boxes, feature: "materials" },
      { href: "/app/styles", label: "Styles and BOM", icon: Shirt, feature: "materials" },
      { href: "/app/workers", label: "Workers and pay", icon: UserCheck, feature: "people" },
      { href: "/app/money", label: "Money and GST", icon: IndianRupee, feature: "invoicing", approver: true },
      { href: "/app/trace", label: "Trace a batch", icon: Waypoints, feature: "quality" },
    ],
  },
];

const SETTINGS: Item = { href: "/app/settings", label: "Settings", icon: Settings };

function NavItem({ item, path }: { item: Item; path: string }) {
  const active = item.href === "/app" ? path === "/app" : (path === item.href || path.startsWith(`${item.href}/`));
  const Icon = item.icon;
  return (
    <Link href={item.href} aria-current={active ? "page" : undefined} className="nav-link">
      <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <span className="truncate">{item.label}</span>
    </Link>
  );
}

const visible = (off: Feature[], approver: boolean) => (i: Item) => (!i.feature || !off.includes(i.feature)) && (!i.approver || approver);

/** Every screen, grouped by the job it belongs to. */
export function NavLinks({ off, approver }: { off: Feature[]; approver: boolean }) {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  // Bring the current screen's link into view in the long rail, without moving the page.
  useEffect(() => {
    const on = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    const box = nav.current?.parentElement;
    if (!on || !box) return;
    const top = on.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (top < 20 || top > box.clientHeight - 64) box.scrollTop += top - box.clientHeight / 2;
  }, [path]);
  return (
    <nav ref={nav} aria-label="Main">
      {GROUPS.map((g) => (
        <div key={g.heading}>
          <p className="nav-heading">{g.heading}</p>
          <div className="space-y-px">
            {g.items.filter(visible(off, approver)).map((i) => <NavItem key={i.href} item={i} path={path} />)}
          </div>
        </div>
      ))}
    </nav>
  );
}

const TABS: Item[] = [
  { href: "/app", label: "Home", icon: LayoutDashboard },
  { href: "/app/orders", label: "Orders", icon: FileText },
  { href: "/app/floor", label: "Floor", icon: Factory },
  { href: "/app/inbox", label: "Inbox", icon: MessageCircle },
];

/** Phones: the four everyday screens under the thumb, and everything else in a sheet. */
export function MobileNav({ off, approver, children }: { off: Feature[]; approver: boolean; children: React.ReactNode }) {
  const path = usePathname();
  const sheet = useRef<HTMLDialogElement>(null);
  useEffect(() => sheet.current?.close(), [path]);
  const tab = "flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium";
  return (
    <>
      <nav aria-label="Quick links" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface/95 px-2 pb-[max(6px,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-md print:hidden lg:hidden">
        {TABS.map((t) => {
          const on = t.href === "/app" ? path === "/app" : path.startsWith(t.href);
          return (
            <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined} className={`${tab} ${on ? "text-link" : "text-muted"}`}>
              <t.icon className="h-[22px] w-[22px]" strokeWidth={on ? 2.1 : 1.7} aria-hidden="true" />
              {t.label}
            </Link>
          );
        })}
        <button type="button" onClick={() => sheet.current?.showModal()} className={`${tab} text-muted`}>
          <Menu className="h-[22px] w-[22px]" strokeWidth={1.7} aria-hidden="true" />
          Menu
        </button>
      </nav>
      <dialog ref={sheet} aria-label="Menu" className="sheet denim lg:hidden" onClick={(e) => e.target === e.currentTarget && sheet.current?.close()}>
        <div className="p-4 pb-[max(20px,env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between pl-3">
            <h2 className="text-lg font-semibold">Menu</h2>
            <button type="button" onClick={() => sheet.current?.close()} className="grid h-11 w-11 place-items-center rounded-xl text-muted" aria-label="Close menu"><X className="h-5 w-5" aria-hidden="true" /></button>
          </div>
          <nav aria-label="All screens">
            {GROUPS.map((g) => (
              <div key={g.heading}>
                <p className="nav-heading !mt-3">{g.heading}</p>
                <div className="grid grid-cols-2 gap-1 [&_.nav-link]:min-h-11 [&_.nav-link_span]:whitespace-normal [&_.nav-link_span]:leading-tight">
                  {g.items.filter(visible(off, approver)).map((i) => <NavItem key={i.href} item={i} path={path} />)}
                </div>
              </div>
            ))}
          </nav>
          <div className="mt-4 border-t border-line pt-3"><SettingsLink />{children}</div>
        </div>
      </dialog>
    </>
  );
}

export function SettingsLink() {
  const path = usePathname();
  return <NavItem item={SETTINGS} path={path} />;
}

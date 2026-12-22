"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Boxes, Building2, CalendarCheck, CalendarRange, CheckCheck, ClipboardCheck, Factory, FileText, IndianRupee, LayoutDashboard, MessageCircle, MessageCircleQuestion, Mic, PackageSearch, RadioTower, Scissors, Settings, Shirt, ShoppingCart, TriangleAlert, Truck, UserCheck, Users, Warehouse, Waypoints, type LucideIcon } from "lucide-react";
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
      {item.label}
    </Link>
  );
}

/** Grouped links on wide screens; one scrolling row on phones (headings hidden, Settings included). */
export function NavLinks({ off, approver }: { off: Feature[]; approver: boolean }) {
  const path = usePathname();
  const shown = (i: Item) => (!i.feature || !off.includes(i.feature)) && (!i.approver || approver);
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:block lg:overflow-visible lg:pb-0">
      {GROUPS.map((g) => (
        <div key={g.heading} className="contents lg:block">
          <p className="nav-heading hidden lg:block">{g.heading}</p>
          <div className="contents lg:block lg:space-y-0.5">
            {g.items.filter(shown).map((i) => (
              <NavItem key={i.href} item={i} path={path} />
            ))}
          </div>
        </div>
      ))}
      <div className="contents lg:hidden">
        <NavItem item={SETTINGS} path={path} />
      </div>
    </nav>
  );
}

export function SettingsLink() {
  const path = usePathname();
  return <NavItem item={SETTINGS} path={path} />;
}

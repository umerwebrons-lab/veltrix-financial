"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Repeat, FileText, Banknote, Building2, CalendarClock, CircleCheck, PiggyBank,
  ChartColumn, Gauge, Users, Settings, Inbox, Globe, ScrollText, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LogoMark, Wordmark } from "@/components/ui/primitives";
import type { NavGroup } from "./nav";

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard, Repeat, FileText, Banknote, Building2, CalendarClock, CircleCheck, PiggyBank, ChartColumn, Gauge, Users, Settings, Inbox, Globe, ScrollText,
};

export function Sidebar({ groups, orgName, onNavigate }: { groups: NavGroup[]; orgName: string; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 px-5 pt-5 pb-4">
        <LogoMark size={38} />
        <div className="min-w-0">
          <Wordmark className="block leading-6" />
          <p className="truncate text-[12.5px] leading-4 text-muted" title={orgName}>{orgName}</p>
        </div>
      </div>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 pb-6">
        {groups.map((g) => (
          <div key={g.label} className="mt-4 first:mt-1">
            <p className="px-2 pb-1.5 text-[12px] font-medium text-faint">{g.label}</p>
            <ul className="flex flex-col gap-px">
              {g.items.map((item) => {
                const active = item.href === "/" ? pathname === "/" : pathname === item.href || pathname.startsWith(`${item.href}/`);
                const Icon = ICONS[item.icon] ?? LayoutDashboard;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex items-center gap-2.5 rounded-[var(--radius-control)] px-2 py-[7px] text-[13.5px] transition-colors",
                        active ? "bg-primary-soft font-semibold text-primary" : "text-ink-2 hover:bg-wash hover:text-ink",
                      )}
                    >
                      {active && <span aria-hidden className="absolute -left-3 top-1.5 bottom-1.5 w-[3px] rounded-r bg-primary" />}
                      <Icon size={16} strokeWidth={active ? 2.2 : 1.8} className={active ? "text-primary" : "text-faint"} />
                      {item.label}
                      {!!item.count && <span className={cn("num ml-auto rounded-full px-1.5 text-[11.5px] font-semibold leading-[18px]", active ? "bg-primary text-white" : "bg-wash text-ink-2")}><span className="sr-only">, waiting: </span>{item.count > 99 ? "99+" : item.count}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );
}

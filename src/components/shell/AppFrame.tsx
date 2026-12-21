"use client";
import { useState } from "react";
import { Menu, X, LogOut, Bell, UserRound, Search } from "lucide-react";
import Link from "next/link";
import { LogoMark } from "@/components/ui/primitives";
import { Sidebar } from "./Sidebar";
import { QuickSearch } from "./QuickSearch";
import type { NavGroup } from "./nav";

type Props = {
  groups: NavGroup[];
  orgName: string;
  user: { name: string; email: string; roleLabel: string };
  unread: number;
  logout: () => Promise<void>;
  children: React.ReactNode;
};

export function AppFrame({ groups, orgName, user, unread, logout, children }: Props) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="sticky top-0 hidden h-dvh border-r border-line bg-surface lg:block">
        <Sidebar groups={groups} orgName={orgName} />
      </aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-ink/30" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[260px] border-r border-line bg-surface">
            <button className="absolute top-4 right-3 rounded p-1.5 text-muted hover:bg-wash" onClick={() => setOpen(false)} aria-label="Close navigation"><X size={18} /></button>
            <Sidebar groups={groups} orgName={orgName} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-canvas/85 px-4 backdrop-blur sm:px-6">
          <button className="rounded p-1.5 text-ink-2 hover:bg-wash lg:hidden" onClick={() => setOpen(true)} aria-label="Open navigation"><Menu size={20} /></button>
          <Link href="/" className="rounded-[var(--radius-control)] lg:hidden" aria-label="Veltrix, dashboard"><LogoMark size={28} /></Link>
          <button type="button" onClick={() => window.dispatchEvent(new Event("veltrix:search"))}
            className="group flex h-9 min-w-0 items-center gap-2.5 rounded-[var(--radius-control)] border border-line bg-surface px-3 text-[13.5px] text-muted transition-colors hover:border-faint sm:w-72" aria-label="Search (Ctrl+K)">
            <Search size={16} aria-hidden className="shrink-0" /><span className="hidden truncate sm:inline">Search</span>
            <kbd className="ml-auto hidden rounded border border-line bg-canvas px-1.5 font-mono text-[11px] sm:block">Ctrl K</kbd>
          </button>
          <div className="flex-1" />
          <Link href="/notifications" className="relative rounded-[var(--radius-control)] p-2 text-ink-2 hover:bg-wash" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
            <Bell size={18} />
            {unread > 0 && <span className="absolute top-1 right-1 min-w-4 rounded-full bg-danger px-1 text-center text-[10.5px] font-semibold leading-4 text-white">{unread > 9 ? "9+" : unread}</span>}
          </Link>
          <div className="relative">
            <button onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-haspopup="menu"
              className="flex items-center gap-2.5 rounded-[var(--radius-control)] py-1 pr-2 pl-1 hover:bg-wash">
              <span className="grid size-8 place-items-center rounded-full bg-primary text-[12px] font-semibold text-white">{initials}</span>
              <span className="hidden text-left sm:block">
                <span className="block text-[13px] font-semibold leading-tight">{user.name}</span>
                <span className="block text-[12px] leading-tight text-muted">{user.roleLabel}</span>
              </span>
            </button>
            {menu && (
              <div role="menu" className="pop absolute right-0 mt-1.5 w-60 origin-top-right rounded-[var(--radius-panel)] border border-line bg-surface p-1.5 shadow-[var(--shadow-pop)]">
                <p className="truncate px-2.5 py-2 text-[12.5px] text-muted">{user.email}</p>
                <Link role="menuitem" href="/account" onClick={() => setMenu(false)} className="flex items-center gap-2 rounded-[var(--radius-control)] px-2.5 py-2 text-[13.5px] text-ink-2 hover:bg-wash"><UserRound size={15} /> Your account</Link>
                <form action={logout}>
                  <button role="menuitem" className="flex w-full items-center gap-2 rounded-[var(--radius-control)] px-2.5 py-2 text-[13.5px] text-ink-2 hover:bg-wash">
                    <LogOut size={15} /> Sign out
                  </button>
                </form>
              </div>
            )}
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-7 sm:px-6 lg:px-8">{children}</main>
        <QuickSearch groups={groups} />
      </div>
    </div>
  );
}

import type { Permission } from "@/lib/rbac";

export type NavItem = { href: string; label: string; icon: string; permission: Permission; count?: number };
export type NavGroup = { label: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  { label: "Overview", items: [{ href: "/", label: "Dashboard", icon: "LayoutDashboard", permission: "dashboard:read" }] },
  { label: "Spend", items: [
    { href: "/subscriptions", label: "Subscriptions", icon: "Repeat", permission: "subscription:read" },
    { href: "/domains", label: "Domains and hosting", icon: "Globe", permission: "subscription:read" },
    { href: "/documents", label: "Documents", icon: "Inbox", permission: "invoice:read" },
    { href: "/invoices", label: "Invoices", icon: "FileText", permission: "invoice:read" },
    { href: "/payments", label: "Payments", icon: "Banknote", permission: "payment:read" },
    { href: "/vendors", label: "Vendors", icon: "Building2", permission: "vendor:read" },
  ]},
  { label: "Planning", items: [
    { href: "/renewals", label: "Renewals", icon: "CalendarClock", permission: "renewal:read" },
    { href: "/approvals", label: "Approvals", icon: "CircleCheck", permission: "approval:act" },
    { href: "/budgets", label: "Budgets", icon: "PiggyBank", permission: "budget:read" },
  ]},
  { label: "Insight", items: [
    { href: "/reports", label: "Reports", icon: "ChartColumn", permission: "report:read" },
    { href: "/ai-usage", label: "AI usage", icon: "Gauge", permission: "ai:read" },
  ]},
  { label: "Admin", items: [
    { href: "/team", label: "Team", icon: "Users", permission: "team:manage" },
    { href: "/audit", label: "Audit log", icon: "ScrollText", permission: "audit:read" },
    { href: "/settings", label: "Settings", icon: "Settings", permission: "settings:read" },
  ]},
];

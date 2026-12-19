import { formatMoney, toDecimal } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { BudgetStatus } from "@/server/queries/budgets";
import type { Names } from "@/server/queries/reports";
import { Badge } from "@/components/ui/status";

export const EVERY = { monthly: "Every month", quarterly: "Every quarter", annual: "Every year" } as const;
export const SCOPE_LABELS = { organization: "Whole organization", department: "Department", category: "Category", vendor: "Vendor", subscription: "Subscription" } as const;

export const scopeText = (b: BudgetStatus["budget"], names: Names): string =>
  b.scope === "organization" ? SCOPE_LABELS.organization : `${SCOPE_LABELS[b.scope]}: ${names[b.scope].get(b.scopeRefId ?? "") ?? "Unknown"}`;

export function HealthBadge({ b }: { b: BudgetStatus }) {
  if (b.budget.archivedAt) return <Badge>Stopped</Badge>;
  if (!b.running) return <Badge>Not started</Badge>;
  return b.health === "over" ? <Badge tone="danger">Over the limit</Badge> : b.health === "at_risk" ? <Badge tone="warning">Likely to go over</Badge> : <Badge tone="paid">Within the limit</Badge>;
}

/**
 * Paid, owed and expected against the limit. If together they pass the limit, the bar runs past the marker
 * instead of stopping at 100%, so it shows by how much.
 */
export function BudgetBar({ b, className }: { b: BudgetStatus; className?: string }) {
  const c = b.budget.currencyCode, n = (v: string) => Math.max(0, toDecimal(v).toNumber());
  const limit = n(b.limit), scale = Math.max(limit, n(b.spent) + n(b.owed) + n(b.expected)) || 1;
  const parts = [["Paid", b.spent, "bg-success"], ["Owed", b.owed, "bg-primary"], ["Expected", b.expected, "hatch-forecast"]] as const;
  return (
    <div className={cn("relative", className)} role="img" aria-label={`${parts.map(([l, v]) => `${l} ${formatMoney(v, c)}`).join(", ")}, of a limit of ${formatMoney(b.limit, c)}`}>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-wash">
        {parts.map(([label, v, fill]) => n(v) > 0 && <span key={label} title={`${label}: ${formatMoney(v, c)}`} className={cn("block min-w-[2px] shrink-0", fill)} style={{ width: `calc(${(n(v) / scale) * 100}% - 2px)` }} />)}
      </div>
      {scale > limit && <span aria-hidden className="absolute -top-1 -bottom-1 w-0.5 bg-ink" style={{ left: `${(limit / scale) * 100}%` }} />}
    </div>
  );
}

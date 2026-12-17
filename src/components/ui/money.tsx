import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

/** Renders an amount with its ISO currency code. Amounts are strings (never JS floats in logic). */
export function Money({ amount, currency, className, compact }: { amount: string | null | undefined; currency: string; className?: string; compact?: boolean }) {
  if (amount === null || amount === undefined) return <span className="text-faint">—</span>;
  return (
    <span className={cn("num whitespace-nowrap", className)}>
      {formatMoney(amount, currency, { compact })}
    </span>
  );
}

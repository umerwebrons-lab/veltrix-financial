import { Badge } from "@/components/ui/status";
import { cn } from "@/lib/utils";
import { daysBetween, formatDate } from "@/lib/dates";
import { assetState, expiryText, type AssetState } from "@/lib/web-assets";
import type { WebAsset } from "@/server/queries/web-assets";

const STATE: Record<AssetState, [string, React.ComponentProps<typeof Badge>["tone"]]> = {
  active: ["Active", "paid"], not_renewing: ["Not renewing", "neutral"], cancelled: ["Cancelled", "neutral"], expired: ["Expired", "danger"], check: ["Check renewal", "warning"],
};
export function AssetBadge({ a, today }: { a: WebAsset; today: string }) {
  const [label, tone] = STATE[assetState(a, today)];
  return <Badge tone={tone}>{label}</Badge>;
}

/** The date, with a countdown once it's close enough to matter. */
export function Expiry({ a, today, className }: { a: WebAsset; today: string; className?: string }) {
  const days = daysBetween(today, a.expiresOn);
  const show = a.status !== "cancelled" && days <= 60;
  return (
    <span className={className}>
      {formatDate(a.expiresOn)}
      {show && <span className={cn("block text-[12.5px]", days < 0 ? "text-danger-ink" : days <= 30 ? "text-warning-ink" : "text-muted")}>{expiryText(a.expiresOn, today)}</span>}
    </span>
  );
}

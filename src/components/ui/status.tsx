import { cn } from "@/lib/utils";

type Tone = "neutral" | "owed" | "paid" | "forecast" | "warning" | "danger";
const tones: Record<Tone, string> = {
  neutral: "bg-wash text-ink-2",
  owed: "bg-primary-soft text-primary",
  paid: "bg-success-soft text-success-ink",
  forecast: "bg-secondary-soft text-secondary",
  warning: "bg-warning-soft text-warning-ink",
  danger: "bg-danger-soft text-danger-ink",
};

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-medium whitespace-nowrap", tones[tone], className)}>
      <span aria-hidden className="size-1.5 rounded-full bg-current opacity-80" />
      {children}
    </span>
  );
}

// One vocabulary for statuses across the product.
const STATUS: Record<string, [string, Tone]> = {
  // invoices
  draft: ["Draft", "neutral"], open: ["Open", "owed"], partially_paid: ["Partially paid", "owed"],
  paid: ["Paid", "paid"], void: ["Void", "neutral"], disputed: ["Disputed", "warning"], overdue: ["Overdue", "danger"],
  // payments
  pending: ["Pending verification", "warning"], verified: ["Verified", "paid"], failed: ["Failed", "danger"], reversed: ["Reversed", "danger"],
  // subscriptions
  trial: ["Trial", "forecast"], active: ["Active", "paid"], paused: ["Paused", "warning"], cancelled: ["Cancelled", "neutral"],
  expired: ["Expired", "neutral"], archived: ["Archived", "neutral"],
  // renewals
  scheduled: ["Scheduled", "forecast"], awaiting_approval: ["Awaiting approval", "warning"], renewed: ["Confirmed", "paid"], skipped: ["Skipped", "neutral"],
  // documents
  uploaded: ["Uploaded", "neutral"], processing: ["Processing", "forecast"], awaiting_budget: ["Waiting for AI budget", "warning"],
  needs_review: ["Needs review", "warning"], extracted: ["Ready to confirm", "owed"], linked: ["Linked", "paid"], rejected: ["Rejected", "neutral"],
};

export function StatusBadge({ status }: { status: string }) {
  const [label, tone] = STATUS[status] ?? [status.replace(/_/g, " "), "neutral" as Tone];
  return <Badge tone={tone}>{label}</Badge>;
}

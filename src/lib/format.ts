const CYCLE: Record<string, string> = { daily: "day", weekly: "week", monthly: "month", quarterly: "quarter", semiannual: "6 months", annual: "year" };

export function cycleLabel(cycle: string | null, unit: string | null, count: number | null): string {
  if (!cycle) return "—";
  if (cycle !== "custom") return `per ${CYCLE[cycle] ?? cycle}`;
  return `every ${count} ${unit}${count === 1 ? "" : "s"}`;
}

export const METHOD_LABEL: Record<string, string> = {
  bank_transfer: "Bank transfer", credit_card: "Credit card", debit_card: "Debit card", ach: "ACH", wire: "Wire",
  check: "Cheque", direct_debit: "Direct debit", other: "Other",
};

export const ROLE_HELP: Record<string, string> = {
  owner: "Everything, including organization settings and AI limits.",
  finance_admin: "Everything except owner-only settings. Can manage the team.",
  finance_operator: "Records vendors, subscriptions, invoices and payments. Can't verify payments.",
  approver: "Approves invoices, verifies payments and decides renewals.",
  department_manager: "Views spend and decides renewals for their area.",
  auditor: "Read-only access to everything, including the audit log.",
  viewer: "Read-only access to subscriptions and vendors.",
};

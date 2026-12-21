/** Wording for the audit log. Unknown actions still read as words, so a new one never disappears. */
export const AUDIT_AREAS: Record<string, { label: string; prefixes: string[] }> = {
  invoices: { label: "Invoices and documents", prefixes: ["invoice", "credit_note", "document"] },
  payments: { label: "Payments", prefixes: ["payment", "allocation", "refund"] },
  subscriptions: { label: "Subscriptions and renewals", prefixes: ["subscription", "renewal", "web_asset"] },
  vendors: { label: "Vendors", prefixes: ["vendor"] },
  planning: { label: "Budgets, rates and exports", prefixes: ["budget", "fx_rate", "report"] },
  access: { label: "Sign-in and team", prefixes: ["auth", "team"] },
  settings: { label: "Settings", prefixes: ["settings", "ai_settings", "category", "department", "cost_center", "tag"] },
};

const THINGS: Record<string, string> = {
  credit_note: "credit note", web_asset: "domain or hosting plan", fx_rate: "exchange rate", allocation: "payment allocation", ai_settings: "AI settings", settings: "settings", cost_center: "cost center",
};
const VERBS: Record<string, string> = {
  create: "Added", update: "Changed", delete: "Deleted", approve: "Approved", void: "Voided", reverse: "Reversed", record: "Recorded", verify: "Verified", fail: "Marked as failed:", archive: "Archived", restore: "Restored",
  rename: "Renamed", upload: "Uploaded", reject: "Rejected", reopen: "Reopened", link: "Linked", unlink: "Unlinked", attach: "Attached", confirm: "Confirmed", renew: "Renewed", cancel: "Cancelled", pause: "Paused", resume: "Resumed", allocate: "Applied",
};
const EXACT: Record<string, string> = {
  "auth.login": "Entered their password", "auth.login_failed": "Failed to sign in", "auth.mfa_enrolled": "Turned on two-step verification", "auth.mfa_failed": "Entered a wrong verification code", "auth.mfa_verified": "Signed in", "auth.device_remembered": "Remembered a device for 30 days", "auth.device_used": "Signed in on a remembered device", "auth.device_removed": "Removed a remembered device", "auth.password_changed": "Changed their password", "auth.recovery_codes_renewed": "Made new recovery codes", "team.mfa_reset": "Reset someone's two-step verification", "auth.password_reset_requested": "Asked for a password reset link", "auth.password_reset": "Chose a new password through a reset link",
  "budget.change_limit": "Changed a budget limit", "document.rejected_malware": "Blocked an infected upload", "invoice.request_approval": "Asked for approval of an invoice", "invoice.reject_approval": "Declined an invoice",
  "report.export": "Exported a report", "subscription.price_change": "Changed a subscription price", "subscription.terms_change": "Changed subscription terms", "team.invite": "Invited someone",
  "team.invite_accepted": "Accepted an invitation", "team.invite_revoke": "Withdrew an invitation", "team.suspend": "Suspended someone", "team.reactivate": "Restored someone's access", "team.role_change": "Changed someone's role", "vendor.alias_add": "Added another name for a vendor", "vendor.alias_remove": "Removed another name of a vendor",
};

export function auditLabel(action: string): string {
  if (EXACT[action]) return EXACT[action];
  const [kind = "", verb = ""] = action.split(".");
  const thing = THINGS[kind] ?? kind.replace(/_/g, " ");
  return VERBS[verb] ? `${VERBS[verb]} ${thing}` : `${thing.charAt(0).toUpperCase()}${thing.slice(1)}: ${verb.replace(/_/g, " ")}`;
}

const HREF: Record<string, (id: string) => string> = {
  invoice: (id) => `/invoices/${id}`, credit_note: (id) => `/invoices/${id}`, document: (id) => `/documents/${id}`, payment: (id) => `/payments/${id}`, subscription: (id) => `/subscriptions/${id}`,
  renewal: (id) => `/renewals/${id}`, vendor: (id) => `/vendors/${id}`, budget: (id) => `/budgets/${id}`,
};
export const auditHref = (type: string | null, id: string | null): string | null => (type && id && HREF[type] ? HREF[type](id) : null);

const isEmpty = (v: unknown) => v === null || v === undefined || v === "" || (typeof v === "object" && Object.keys(v).length === 0);
/** Amounts come out of the database as "300.000000". */
const tidy = (v: string) => (/^-?\d+\.\d{3,}$/.test(v) ? v.replace(/(\.\d\d\d*?)0+$/, "$1") : v);
const show = (v: unknown): string => (isEmpty(v) ? "empty" : typeof v === "boolean" ? (v ? "yes" : "no") : typeof v === "object" ? JSON.stringify(v) : tidy(String(v)));
/** Bookkeeping that says nothing about the change. */
const INTERNAL = new Set(["id", "organizationId", "createdAt", "updatedAt", "createdBy"]);
const words = (key: string) => { const t = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What changed, field by field. Fields that stayed the same are left out. */
export function auditChanges(before: unknown, after: unknown): { field: string; before: string | null; after: string | null }[] {
  const b = isObject(before) ? before : before == null ? null : { value: before }, a = isObject(after) ? after : after == null ? null : { value: after };
  return [...new Set([...Object.keys(b ?? {}), ...Object.keys(a ?? {})])].filter((k) => !INTERNAL.has(k) && !(isEmpty(b?.[k]) && isEmpty(a?.[k])) && (!b || !a || show(b[k]) !== show(a[k])))
    .map((k) => ({ field: words(k), before: b && k in b ? show(b[k]) : null, after: a && k in a ? show(a[k]) : null }));
}

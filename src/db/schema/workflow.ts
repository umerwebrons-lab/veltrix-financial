import { pgTable, uuid, text, integer, pgEnum, jsonb, date, index, uniqueIndex, numeric, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizations, users } from "./auth";
import { id, ts, createdAt, updatedAt, money, currency } from "./_columns";

// ── Approvals ────────────────────────────────────────────────────────────────
export const approvalStatusEnum = pgEnum("approval_status", ["pending", "approved", "rejected", "cancelled"]);
export const approvalTypeEnum = pgEnum("approval_type", [
  "invoice_approval", "payment_verification", "renewal", "cancellation", "budget",
]);

export const approvalRequests = pgTable("approval_requests", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  type: approvalTypeEnum("type").notNull(),
  resourceType: text("resource_type").notNull(),
  resourceId: uuid("resource_id").notNull(),
  title: text("title").notNull(),
  amount: money("amount"),
  currencyCode: currency(),
  /** Null when Veltrix opened it (a renewal that needs a decision). */
  requestedBy: uuid("requested_by").references(() => users.id),
  assignedTo: uuid("assigned_to").references(() => users.id),
  status: approvalStatusEnum("status").notNull().default("pending"),
  dueAt: ts("due_at"),
  resolvedBy: uuid("resolved_by").references(() => users.id),
  resolvedAt: ts("resolved_at"),
  resolutionNote: text("resolution_note"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  // Only one open request per resource+type.
  uniqueIndex("approval_open_uq").on(t.organizationId, t.type, t.resourceId).where(sql`status = 'pending'`),
  index("approval_org_status_idx").on(t.organizationId, t.status),
]);

// ── Budgets ──────────────────────────────────────────────────────────────────
export const budgetScopeEnum = pgEnum("budget_scope", ["organization", "department", "category", "vendor", "subscription"]);
export const budgetPeriodEnum = pgEnum("budget_period", ["monthly", "quarterly", "annual"]);

/**
 * A spending limit that repeats every period until it's stopped. Periods are counted from `period_start`
 * (always the 1st of a month, so a fiscal year can start in any month). Amounts are in the org's base currency.
 */
export const budgets = pgTable("budgets", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  scope: budgetScopeEnum("scope").notNull().default("organization"),
  scopeRefId: uuid("scope_ref_id"),
  periodType: budgetPeriodEnum("period_type").notNull().default("monthly"),
  periodStart: date("period_start").notNull(),
  /** Last day it applies. Null while the budget keeps repeating. */
  periodEnd: date("period_end"),
  /** Limit per period from `period_start`. Later changes are rows in `budget_changes`. */
  amount: money("amount").notNull(),
  currencyCode: currency().notNull(),
  ownerId: uuid("owner_id").references(() => users.id),
  archivedAt: ts("archived_at"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("budgets_org_period_idx").on(t.organizationId, t.periodStart),
  // One running budget per thing and rhythm; two would disagree about the same money.
  uniqueIndex("budgets_scope_uq").on(t.organizationId, t.scope, sql`coalesce(scope_ref_id, '00000000-0000-0000-0000-000000000000')`, t.periodType).where(sql`archived_at IS NULL`),
  check("budgets_period_ck", sql`${t.periodEnd} >= ${t.periodStart}`),
  check("budgets_start_ck", sql`extract(day from ${t.periodStart}) = 1`),
  check("budgets_scope_ck", sql`(${t.scope} = 'organization') = (${t.scopeRefId} IS NULL)`),
  check("budgets_amount_ck", sql`${t.amount} >= 0`),
]);

/** A new limit from a given period on. Earlier periods keep the limit they had. */
export const budgetChanges = pgTable("budget_changes", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  budgetId: uuid("budget_id").notNull().references(() => budgets.id, { onDelete: "cascade" }),
  effectiveFrom: date("effective_from").notNull(),
  amount: money("amount").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("budget_changes_uq").on(t.budgetId, t.effectiveFrom),
  check("budget_changes_amount_ck", sql`${t.amount} >= 0`),
]);

// ── Currency ─────────────────────────────────────────────────────────────────
export const currencies = pgTable("currencies", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  minorUnits: integer("minor_units").notNull().default(2),
});

/** rate = units of `quote` per 1 unit of `base`, effective on `effective_date`. */
export const fxRates = pgTable("fx_rates", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  baseCurrency: currency("base_currency").notNull(),
  quoteCurrency: currency("quote_currency").notNull(),
  rate: numeric("rate", { precision: 24, scale: 10 }).notNull(),
  effectiveDate: date("effective_date").notNull(),
  source: text("source").notNull().default("manual"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("fx_rates_uq").on(t.organizationId, t.baseCurrency, t.quoteCurrency, t.effectiveDate),
  check("fx_rates_rate_ck", sql`${t.rate} > 0`),
]);

// ── Notifications ────────────────────────────────────────────────────────────
export const notifications = pgTable("notifications", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  href: text("href"),
  /** Deterministic key so a scheduled notification is created at most once. */
  dedupeKey: text("dedupe_key").notNull(),
  readAt: ts("read_at"),
  emailStatus: text("email_status"), // null (in-app only) | queued | sent | failed | skipped (no SMTP configured)
  emailAttempts: integer("email_attempts").notNull().default(0),
  emailSentAt: ts("email_sent_at"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("notifications_dedupe_uq").on(t.userId, t.dedupeKey),
  index("notifications_user_unread_idx").on(t.userId, t.readAt),
  index("notifications_email_queue_idx").on(t.createdAt).where(sql`email_status = 'queued'`),
]);

// ── Background job execution log ─────────────────────────────────────────────
export const jobRunStatusEnum = pgEnum("job_run_status", ["running", "succeeded", "failed"]);

export const jobRuns = pgTable("job_runs", {
  id: id(),
  jobName: text("job_name").notNull(),
  /** Idempotency key, e.g. "renewals:generate:2026-12-18". */
  runKey: text("run_key").notNull(),
  status: jobRunStatusEnum("status").notNull().default("running"),
  attempts: integer("attempts").notNull().default(1),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  stats: jsonb("stats"),
  error: text("error"),
}, (t) => [uniqueIndex("job_runs_uq").on(t.jobName, t.runKey)]);

// ── Audit ────────────────────────────────────────────────────────────────────
/** Append-only (UPDATE/DELETE blocked by trigger in migration). */
export const auditEvents = pgTable("audit_events", {
  id: id(),
  organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "cascade" }),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
  actorEmail: text("actor_email"),
  action: text("action").notNull(),
  resourceType: text("resource_type"),
  resourceId: text("resource_id"),
  before: jsonb("before"),
  after: jsonb("after"),
  ipAddress: text("ip_address"),
  createdAt: createdAt(),
}, (t) => [
  index("audit_org_created_idx").on(t.organizationId, t.createdAt),
  index("audit_resource_idx").on(t.resourceType, t.resourceId),
]);

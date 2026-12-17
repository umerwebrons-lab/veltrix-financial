import { pgTable, uuid, text, integer, pgEnum, date, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizations, users } from "./auth";
import { vendors } from "./vendors";
import { departments, brands, costCenters, categories } from "./org";
import { id, ts, createdAt, updatedAt, money, currency } from "./_columns";

export const subscriptionStatusEnum = pgEnum("subscription_status", [
  "trial", "active", "paused", "cancelled", "expired", "archived",
]);

export const billingCycleEnum = pgEnum("billing_cycle", [
  "daily", "weekly", "monthly", "quarterly", "semiannual", "annual", "custom",
]);

export const intervalUnitEnum = pgEnum("interval_unit", ["day", "week", "month", "year"]);

export const renewalModeEnum = pgEnum("renewal_mode", ["auto", "manual_approval"]);

export const subscriptions = pgTable("subscriptions", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  vendorId: uuid("vendor_id").notNull().references(() => vendors.id),
  name: text("name").notNull(),
  description: text("description"),
  categoryId: uuid("category_id").references(() => categories.id),
  departmentId: uuid("department_id").references(() => departments.id),
  brandId: uuid("brand_id").references(() => brands.id),
  costCenterId: uuid("cost_center_id").references(() => costCenters.id),
  ownerId: uuid("owner_id").references(() => users.id),
  status: subscriptionStatusEnum("status").notNull().default("active"),
  planName: text("plan_name"),
  seats: integer("seats"),
  renewalMode: renewalModeEnum("renewal_mode").notNull().default("auto"),
  trialEndDate: date("trial_end_date"),
  pausedAt: ts("paused_at"),
  /** Paused subscriptions resume generating renewals from this date (optional). */
  resumeDate: date("resume_date"),
  cancelledAt: ts("cancelled_at"),
  /** Last day service is active after cancellation. */
  cancellationEffectiveDate: date("cancellation_effective_date"),
  archivedAt: ts("archived_at"),
  notes: text("notes"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("subscriptions_org_status_idx").on(t.organizationId, t.status),
  index("subscriptions_vendor_idx").on(t.vendorId),
]);

/**
 * Billing terms. Exactly one open term (effective_to IS NULL) per subscription;
 * a change closes the previous term and inserts a new one (history preserved).
 */
export const subscriptionTerms = pgTable("subscription_terms", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  subscriptionId: uuid("subscription_id").notNull().references(() => subscriptions.id, { onDelete: "cascade" }),
  billingCycle: billingCycleEnum("billing_cycle").notNull(),
  intervalUnit: intervalUnitEnum("interval_unit").notNull(),
  intervalCount: integer("interval_count").notNull(),
  /** IANA timezone in which billing dates are interpreted. */
  billingTimezone: text("billing_timezone").notNull().default("UTC"),
  /** First billing date; later dates are computed from this anchor (no drift). */
  anchorDate: date("anchor_date").notNull(),
  contractStartDate: date("contract_start_date"),
  contractEndDate: date("contract_end_date"),
  noticePeriodDays: integer("notice_period_days").notNull().default(0),
  effectiveFrom: date("effective_from").notNull(),
  effectiveTo: date("effective_to"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("subscription_terms_sub_idx").on(t.subscriptionId),
  uniqueIndex("subscription_terms_open_uq").on(t.subscriptionId).where(sql`effective_to IS NULL`),
  check("subscription_terms_interval_ck", sql`${t.intervalCount} >= 1 AND ${t.intervalCount} <= 3660`),
  check("subscription_terms_notice_ck", sql`${t.noticePeriodDays} >= 0`),
]);

/** Price history. One open row (effective_to IS NULL) per subscription. */
export const subscriptionPrices = pgTable("subscription_prices", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  subscriptionId: uuid("subscription_id").notNull().references(() => subscriptions.id, { onDelete: "cascade" }),
  amount: money("amount").notNull(),
  currencyCode: currency().notNull(),
  effectiveFrom: date("effective_from").notNull(),
  effectiveTo: date("effective_to"),
  changeReason: text("change_reason"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("subscription_prices_sub_idx").on(t.subscriptionId, t.effectiveFrom),
  uniqueIndex("subscription_prices_open_uq").on(t.subscriptionId).where(sql`effective_to IS NULL`),
  check("subscription_prices_amount_ck", sql`${t.amount} >= 0`),
]);

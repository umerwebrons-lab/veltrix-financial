import { pgTable, uuid, text, integer, boolean, pgEnum, date, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizations, users } from "./auth";
import { id, createdAt, updatedAt, money, currency } from "./_columns";

export const webAssetKindEnum = pgEnum("web_asset_kind", ["domain", "hosting"]);
/** "Expired" is derived from the date, never stored. */
export const webAssetStatusEnum = pgEnum("web_asset_status", ["active", "not_renewing", "cancelled"]);

/**
 * A domain or hosting plan and when it runs out. A tracking record, not a ledger entry: what was actually
 * paid for it is an invoice with its payment, like everything else.
 */
export const webAssets = pgTable("web_assets", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  kind: webAssetKindEnum("kind").notNull(),
  name: text("name").notNull(),
  status: webAssetStatusEnum("status").notNull().default("active"),
  /** Whether the provider charges and renews it by itself. */
  autoRenew: boolean("auto_renew").notNull(),
  provider: text("provider").notNull(),
  /** Login name at the provider. Never a password. */
  accountUsername: text("account_username"),
  renewalCost: money("renewal_cost").notNull(),
  currencyCode: currency().notNull(),
  termMonths: integer("term_months").notNull(),
  expiresOn: date("expires_on").notNull(),
  notes: text("notes"),
  /** The last reminder sent, "<expiry date>:<lead>", so each one goes out once. */
  lastReminder: text("last_reminder"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("web_assets_domain_uq").on(t.organizationId, t.name).where(sql`kind = 'domain'`),
  index("web_assets_org_expiry_idx").on(t.organizationId, t.expiresOn),
  check("web_assets_cost_ck", sql`${t.renewalCost} >= 0`),
  check("web_assets_term_ck", sql`${t.termMonths} BETWEEN 1 AND 120`),
]);

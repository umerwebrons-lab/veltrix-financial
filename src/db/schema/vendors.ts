import { pgTable, uuid, text, pgEnum, uniqueIndex, index } from "drizzle-orm/pg-core";
import { organizations } from "./auth";
import { categories } from "./org";
import { id, createdAt, updatedAt, currency } from "./_columns";

export const vendorStatusEnum = pgEnum("vendor_status", ["active", "archived"]);

export const vendors = pgTable("vendors", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** Lowercased, punctuation/legal-suffix stripped name used for matching. */
  normalizedName: text("normalized_name").notNull(),
  website: text("website"),
  billingEmail: text("billing_email"),
  billingCountry: text("billing_country"),
  defaultCurrency: currency("default_currency").notNull().default("USD"),
  taxReference: text("tax_reference"),
  defaultCategoryId: uuid("default_category_id").references(() => categories.id),
  status: vendorStatusEnum("status").notNull().default("active"),
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("vendors_org_normalized_uq").on(t.organizationId, t.normalizedName),
  index("vendors_org_status_idx").on(t.organizationId, t.status),
]);

export const vendorAliases = pgTable("vendor_aliases", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "cascade" }),
  alias: text("alias").notNull(),
  normalizedAlias: text("normalized_alias").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("vendor_aliases_org_alias_uq").on(t.organizationId, t.normalizedAlias),
  index("vendor_aliases_vendor_idx").on(t.vendorId),
]);

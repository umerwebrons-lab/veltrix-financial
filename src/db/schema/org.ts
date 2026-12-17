import { pgTable, uuid, text, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";
import { organizations, users } from "./auth";
import { id, createdAt, updatedAt, ts } from "./_columns";

export const departments = pgTable("departments", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  code: text("code"),
  managerId: uuid("manager_id").references(() => users.id),
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("departments_org_name_uq").on(t.organizationId, t.name)]);

export const categories = pgTable("categories", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  color: text("color"),
  parentId: uuid("parent_id").references((): AnyPgColumn => categories.id),
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("categories_org_name_uq").on(t.organizationId, t.name)]);

export const brands = pgTable("brands", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("brands_org_name_uq").on(t.organizationId, t.name)]);

export const costCenters = pgTable("cost_centers", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  code: text("code"),
  departmentId: uuid("department_id").references(() => departments.id),
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("cost_centers_org_name_uq").on(t.organizationId, t.name)]);

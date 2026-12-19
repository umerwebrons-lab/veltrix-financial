import { pgTable, uuid, text, boolean, integer, pgEnum, uniqueIndex, index, char } from "drizzle-orm/pg-core";
import { id, ts, createdAt, updatedAt } from "./_columns";

export const userRoleEnum = pgEnum("user_role", [
  "owner",
  "finance_admin",
  "finance_operator",
  "approver",
  "supervisor",
  "department_manager",
  "auditor",
  "viewer",
]);

export const membershipStatusEnum = pgEnum("membership_status", ["active", "suspended"]);

export const organizations = pgTable("organizations", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  baseCurrency: char("base_currency", { length: 3 }).notNull().default("USD"),
  timezone: text("timezone").notNull().default("UTC"),
  requireMfa: boolean("require_mfa").notNull().default(true),
  /** Bills are paid before they're entered here: confirming an invoice also records its payment. */
  invoicesArrivePaid: boolean("invoices_arrive_paid").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull(), // stored lowercase
  name: text("name").notNull(),
  passwordHash: text("password_hash"),
  mfaEnabled: boolean("mfa_enabled").notNull().default(false),
  /** TOTP secret, AES-256-GCM encrypted with APP_ENCRYPTION_KEY. */
  mfaSecretEnc: text("mfa_secret_enc"),
  failedLoginCount: integer("failed_login_count").notNull().default(0),
  lockedUntil: ts("locked_until"),
  lastLoginAt: ts("last_login_at"),
  deactivatedAt: ts("deactivated_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("users_email_uq").on(t.email)]);

export const memberships = pgTable("memberships", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: userRoleEnum("role").notNull().default("viewer"),
  status: membershipStatusEnum("status").notNull().default("active"),
  invitedBy: uuid("invited_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("memberships_org_user_uq").on(t.organizationId, t.userId)]);

export const sessions = pgTable("sessions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  /** SHA-256 of the cookie token; the raw token is never stored. */
  tokenHash: text("token_hash").notNull(),
  mfaVerified: boolean("mfa_verified").notNull().default(false),
  expiresAt: ts("expires_at").notNull(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  revokedAt: ts("revoked_at"),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("sessions_token_hash_uq").on(t.tokenHash),
  index("sessions_user_idx").on(t.userId),
]);

/** Browsers that may skip the verification code (never the password) until they expire. */
export const trustedDevices = pgTable("trusted_devices", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** SHA-256 of the cookie token; the raw token is never stored. */
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  lastUsedAt: ts("last_used_at").notNull().defaultNow(),
  revokedAt: ts("revoked_at"),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("trusted_devices_token_hash_uq").on(t.tokenHash), index("trusted_devices_user_idx").on(t.userId)]);

/** Links to choose a new password: one hour, single use. */
export const passwordResets = pgTable("password_resets", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** SHA-256 of the token in the link; the raw token is never stored. */
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("password_resets_token_hash_uq").on(t.tokenHash), index("password_resets_user_idx").on(t.userId)]);

export const mfaRecoveryCodes = pgTable("mfa_recovery_codes", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  usedAt: ts("used_at"),
  createdAt: createdAt(),
}, (t) => [index("mfa_recovery_user_idx").on(t.userId)]);

export const invitations = pgTable("invitations", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: userRoleEnum("role").notNull().default("viewer"),
  tokenHash: text("token_hash").notNull(),
  invitedBy: uuid("invited_by").references(() => users.id), // null = system bootstrap
  expiresAt: ts("expires_at").notNull(),
  acceptedAt: ts("accepted_at"),
  revokedAt: ts("revoked_at"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("invitations_token_hash_uq").on(t.tokenHash),
  index("invitations_org_email_idx").on(t.organizationId, t.email),
]);

/** Fixed-window rate limiting for login/MFA/invite endpoints (works across instances). */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  windowStart: ts("window_start").notNull().defaultNow(),
});

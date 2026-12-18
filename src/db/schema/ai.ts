import { pgTable, uuid, text, integer, pgEnum, boolean, index, numeric } from "drizzle-orm/pg-core";
import { organizations } from "./auth";
import { documents } from "./documents";
import { id, createdAt, updatedAt } from "./_columns";

export const aiUsageStatusEnum = pgEnum("ai_usage_status", ["in_progress", "success", "failed", "timeout", "invalid_output", "skipped_budget"]);

/** Ledger of every paid (or budget-blocked) AI call. */
export const aiUsageEvents = pgTable("ai_usage_events", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  taskType: text("task_type").notNull(), // invoice_extract_light | invoice_extract_advanced | ocr
  documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
  durationMs: integer("duration_ms").notNull().default(0),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  /** Cloudflare Workers AI billing unit; the free allocation is 10,000/day per account. */
  neurons: integer("neurons").notNull().default(0),
  estimatedCostUsd: numeric("estimated_cost_usd", { precision: 14, scale: 6 }).notNull().default("0"),
  status: aiUsageStatusEnum("status").notNull(),
  retryCount: integer("retry_count").notNull().default(0),
  failureReason: text("failure_reason"),
  createdAt: createdAt(),
}, (t) => [
  index("ai_usage_org_created_idx").on(t.organizationId, t.createdAt),
  // The free neuron allocation is per provider account, so the budget guard also sums across orgs.
  index("ai_usage_provider_created_idx").on(t.provider, t.createdAt),
]);

/** Per-organization AI controls. Absent row = defaults from env. */
export const aiSettings = pgTable("ai_settings", {
  organizationId: uuid("organization_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(true),
  /** This organization's share of the free daily neuron allocation (the account-wide cap is AI_DAILY_NEURON_LIMIT). */
  dailyNeuronLimit: integer("daily_neuron_limit").notNull().default(5000),
  dailyLimitUsd: numeric("daily_limit_usd", { precision: 12, scale: 2 }).notNull().default("5"),
  monthlyLimitUsd: numeric("monthly_limit_usd", { precision: 12, scale: 2 }).notNull().default("50"),
  alertThresholdPct: integer("alert_threshold_pct").notNull().default(80),
  maxRetries: integer("max_retries").notNull().default(2),
  timeoutMs: integer("timeout_ms").notNull().default(60000),
  lightModel: text("light_model"),
  advancedModel: text("advanced_model"),
  allowAdvancedEscalation: boolean("allow_advanced_escalation").notNull().default(true),
  updatedAt: updatedAt(),
});

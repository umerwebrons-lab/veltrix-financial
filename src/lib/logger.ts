import { randomUUID } from "crypto";

export type LogLevel = "info" | "warn" | "error";

export interface LogContext {
  org_id?: string;
  user_id?: string;
  duration_ms?: number;
  trace_id?: string;
  [key: string]: unknown;
}

// PII field names that must never be logged
const PII_FIELDS = new Set([
  "email",
  "billingEmail",
  "billing_email",
  "password",
  "token",
  "secret",
  "cardNumber",
  "card_number",
  "cvv",
  "invoiceContents",
  "invoice_contents",
  "phone",
  "address",
  "ssn",
  "taxId",
  "tax_id",
]);

function redactPii(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (PII_FIELDS.has(k)) {
      out[k] = "[REDACTED]";
    } else if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      out[k] = redactPii(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function emit(level: LogLevel, msg: string, ctx: LogContext = {}): void {
  const entry = redactPii({
    level,
    msg,
    timestamp: new Date().toISOString(),
    trace_id: ctx.trace_id ?? randomUUID(),
    ...ctx,
  });
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const log = {
  info(msg: string, ctx?: LogContext): void {
    emit("info", msg, ctx);
  },
  warn(msg: string, ctx?: LogContext): void {
    emit("warn", msg, ctx);
  },
  error(msg: string, ctx?: LogContext): void {
    emit("error", msg, ctx);
  },
};

/** Wrap an async function and log its duration. */
export async function withTiming<T>(
  label: string,
  ctx: Omit<LogContext, "duration_ms">,
  fn: () => Promise<T>
): Promise<T> {
  const start = Date.now();
  try {
    const result = await fn();
    log.info(label, { ...ctx, duration_ms: Date.now() - start });
    return result;
  } catch (err) {
    log.error(label, {
      ...ctx,
      duration_ms: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

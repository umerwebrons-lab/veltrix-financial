import { numeric, timestamp, uuid, char } from "drizzle-orm/pg-core";

// Shared column builders. All timestamps are timestamptz; calendar dates use `date`.
export const id = () => uuid("id").primaryKey().defaultRandom();
export const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
export const createdAt = () => ts("created_at").notNull().defaultNow();
export const updatedAt = () => ts("updated_at").notNull().defaultNow();
/** Monetary amount. Stored as NUMERIC, always handled as string/Decimal in TS. */
export const money = (name: string) => numeric(name, { precision: 20, scale: 6 });
/** ISO-4217 code. */
export const currency = (name = "currency_code") => char(name, { length: 3 });

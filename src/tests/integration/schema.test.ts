import { describe, it, expect, beforeAll } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import * as s from "@/db/schema";
import type { DB } from "@/db";

let db: DB;
let orgA: string, orgB: string, user: string, vendorA: string, vendorB: string;

beforeAll(async () => {
  ({ db } = await createTestDb());
  [{ id: orgA }, { id: orgB }] = await db.insert(s.organizations)
    .values([{ name: "Acme Test", slug: "acme" }, { name: "Other Test", slug: "other" }]).returning({ id: s.organizations.id }) as [{ id: string }, { id: string }];
  [{ id: user }] = await db.insert(s.users).values({ email: "a@example.test", name: "A" }).returning({ id: s.users.id }) as [{ id: string }];
  [{ id: vendorA }] = await db.insert(s.vendors).values({ organizationId: orgA, name: "Figma", normalizedName: "figma" }).returning({ id: s.vendors.id }) as [{ id: string }];
  [{ id: vendorB }] = await db.insert(s.vendors).values({ organizationId: orgB, name: "Figma", normalizedName: "figma" }).returning({ id: s.vendors.id }) as [{ id: string }];
});

const inv = (org: string, vendor: string, num: string, cur = "USD") => ({
  organizationId: org, vendorId: vendor, invoiceNumber: num, normalizedNumber: num.toUpperCase(),
  invoiceDate: "2026-01-01", currencyCode: cur, totalAmount: "100.00", status: "open" as const,
});

describe("schema integrity", () => {
  it("seeds currencies", async () => {
    const rows = await db.select().from(s.currencies);
    expect(rows.find((r) => r.code === "JPY")?.minorUnits).toBe(0);
  });

  it("rejects duplicate invoice per vendor, allows after void and across orgs", async () => {
    const [first] = await db.insert(s.invoices).values(inv(orgA, vendorA, "INV-1")).returning();
    await expect(db.insert(s.invoices).values(inv(orgA, vendorA, "inv-1".toUpperCase()))).rejects.toThrow();
    await db.insert(s.invoices).values(inv(orgB, vendorB, "INV-1")); // other org OK
    await db.update(s.invoices).set({ status: "void" }).where(sql`id = ${first!.id}`);
    await db.insert(s.invoices).values(inv(orgA, vendorA, "INV-1")); // re-entry after void OK
  });

  it("blocks cross-org and cross-currency allocations", async () => {
    const [invB] = await db.insert(s.invoices).values(inv(orgB, vendorB, "B-2")).returning();
    const [invEur] = await db.insert(s.invoices).values(inv(orgA, vendorA, "E-1", "EUR")).returning();
    const [pay] = await db.insert(s.payments).values({
      organizationId: orgA, vendorId: vendorA, paymentDate: "2026-01-02", currencyCode: "USD", amount: "50",
    }).returning();
    await expect(db.insert(s.paymentAllocations).values({ organizationId: orgA, paymentId: pay!.id, invoiceId: invB!.id, amount: "10" })).rejects.toThrow();
    await expect(db.insert(s.paymentAllocations).values({ organizationId: orgA, paymentId: pay!.id, invoiceId: invEur!.id, amount: "10" })).rejects.toThrow();
  });

  it("rejects non-positive payments", async () => {
    await expect(db.insert(s.payments).values({
      organizationId: orgA, vendorId: vendorA, paymentDate: "2026-01-02", currencyCode: "USD", amount: "0",
    })).rejects.toThrow();
  });

  it("keeps audit events append-only", async () => {
    await db.insert(s.auditEvents).values({ organizationId: orgA, actorId: user, action: "test" });
    const cause = (p: Promise<unknown>) => p.then(() => "", (e: { cause?: { message?: string } }) => String(e.cause?.message));
    expect(await cause(db.execute(sql`UPDATE audit_events SET action = 'x'`))).toMatch(/append-only/);
    expect(await cause(db.execute(sql`DELETE FROM audit_events`))).toMatch(/append-only/);
  });
});

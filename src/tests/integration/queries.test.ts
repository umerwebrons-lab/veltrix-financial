import { describe, it, expect, beforeAll } from "vitest";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import type { Actor } from "@/server/domain/common";
import { createVendor } from "@/server/domain/vendors";
import { createSubscription } from "@/server/domain/subscriptions";
import { createInvoice, approveInvoice } from "@/server/domain/invoices";
import { recordPayment, verifyPayment } from "@/server/domain/payments";
import { listVendors, getVendorDetail } from "@/server/queries/vendors";
import { listSubscriptions, getSubscriptionDetail } from "@/server/queries/subscriptions";
import { listInvoices, getInvoiceDetail, listAllocatableInvoices } from "@/server/queries/invoices";
import { listPayments, getPaymentDetail } from "@/server/queries/payments";

// Exercises the real read queries the pages use (catches SQL that only fails at runtime).
let owner: Actor, approver: Actor;
let vendorId: string, subId: string, invoiceId: string, paymentId: string;

beforeAll(async () => {
  const { db } = await createTestDb();
  const o = await makeOrg(db, ["owner", "approver"]);
  owner = o.actors.owner!; approver = o.actors.approver!;
  vendorId = (await createVendor(owner, { name: "Query Vendor", defaultCurrency: "USD", aliases: ["QV"] })).id;
  subId = (await createSubscription(owner, { vendorId, name: "Seats", status: "active", renewalMode: "auto", billingCycle: "monthly",
    anchorDate: "2026-01-01", billingTimezone: "UTC", noticePeriodDays: 0, amount: "10", currency: "USD" })).id;
  invoiceId = (await createInvoice(owner, { vendorId, subscriptionId: subId, invoiceNumber: "Q-1", invoiceDate: "2026-11-01", dueDate: "2026-11-15", currency: "USD",
    lines: [{ description: "x", quantity: "1", unitAmount: "100" }] })).id;
  await approveInvoice(approver, invoiceId);
  paymentId = (await recordPayment(owner, { vendorId, paymentDate: "2026-11-02", currency: "USD", amount: "30", method: "wire", allocations: [{ invoiceId, amount: "30" }] })).id;
  await verifyPayment(approver, paymentId);
});

describe("page queries", () => {
  it("vendors", async () => {
    const list = await listVendors(owner.organizationId, { q: "qv" });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ activeSubscriptions: 1, openInvoices: 1 });
    const d = await getVendorDetail(owner.organizationId, vendorId);
    expect(d?.invoices[0]?.balance).toMatch(/^70\.0+$/);
    expect(d?.outstanding[0]?.amount).toMatch(/^70\.0+$/);
    expect(await getVendorDetail((await makeOrgId()), vendorId)).toBeNull();
  });
  it("subscriptions", async () => {
    expect((await listSubscriptions(owner.organizationId, { q: "seats" }))[0]?.amount).toBe("10.000000");
    const d = await getSubscriptionDetail(owner.organizationId, subId);
    expect(d?.invoices).toHaveLength(1);
    expect(d?.currentTerm?.billingCycle).toBe("monthly");
  });
  it("invoices", async () => {
    const unpaid = await listInvoices(owner.organizationId, "2026-12-01", { filter: "overdue" });
    expect(unpaid[0]?.balance).toMatch(/^70\.0+$/);
    const d = await getInvoiceDetail(owner.organizationId, invoiceId);
    expect(d?.allocations).toHaveLength(1);
    expect(d?.lines).toHaveLength(1);
    const alloc = await listAllocatableInvoices(owner.organizationId, vendorId);
    expect(alloc[0]).toMatchObject({ id: invoiceId });
  });
  it("payments", async () => {
    expect((await listPayments(owner.organizationId, { filter: "verified" }))[0]?.allocated).toMatch(/^30\.0+$/);
    const d = await getPaymentDetail(owner.organizationId, paymentId);
    expect(d?.allocations[0]?.invoiceBalance).toMatch(/^70\.0+$/);
    expect(d?.verifiedByName).toBeTruthy();
  });
});

async function makeOrgId() {
  const { db } = await import("@/db");
  return (await makeOrg(db, ["owner"])).orgId;
}

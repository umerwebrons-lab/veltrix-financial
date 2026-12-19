import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import type { DB } from "@/db";
import * as s from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { auditChanges, auditLabel } from "@/lib/audit-labels";
import { sendBudgetAlerts } from "@/server/budget-alerts";
import { changeBudgetLimit, createBudget } from "@/server/domain/budgets";
import { createInvoice, approveInvoice } from "@/server/domain/invoices";
import { createVendor } from "@/server/domain/vendors";
import { createSubscription } from "@/server/domain/subscriptions";
import { createWebAsset } from "@/server/domain/web-assets";
import { listAuditEvents, listAuditPeople, startOfDay } from "@/server/queries/audit";
import { getBudget } from "@/server/queries/budgets";
import { getInvoiceDetail } from "@/server/queries/invoices";
import { getSubscriptionDetail } from "@/server/queries/subscriptions";
import { getVendorDetail } from "@/server/queries/vendors";
import { getWebAsset } from "@/server/queries/web-assets";

let db: DB;
beforeAll(async () => { ({ db } = await createTestDb()); });

describe("audit log", () => {
  it("is limited to one organization, and filters by area, person and day", async () => {
    const a = await makeOrg(db, ["owner", "finance_admin"]), b = await makeOrg(db, ["owner"]);
    const me = a.actors.owner!, other = a.actors.finance_admin!;
    for (const [actor, action] of [[me, "vendor.create"], [other, "payment.verify"], [me, "ai_settings.update"], [b.actors.owner!, "vendor.create"]] as const) await writeAudit(db, actor, { action });
    await writeAudit(db, { userId: null, email: "system", organizationId: a.orgId }, { action: "subscription.resume" });
    const list = async (f: Parameters<typeof listAuditEvents>[2]) => (await listAuditEvents(a.orgId, "UTC", f)).rows.map((r) => r.action).sort();
    expect(await list({})).toEqual(["ai_settings.update", "payment.verify", "subscription.resume", "vendor.create"]);
    expect(await list({ area: "settings" })).toEqual(["ai_settings.update"]);
    expect(await list({ who: other.userId })).toEqual(["payment.verify"]);
    expect(await list({ who: "system" })).toEqual(["subscription.resume"]);
    expect(await list({ who: b.actors.owner!.userId })).toEqual([]);
    expect(await list({ to: "2020-01-01" })).toEqual([]);
    expect(await list({ from: "nonsense", who: "x' OR 1=1" })).toHaveLength(4);
    expect((await listAuditPeople(a.orgId)).map((p) => p.id).sort()).toEqual([me.userId, other.userId].sort());
  });
  it("starts days in the organization's time zone, also when clocks change", () => {
    expect(startOfDay("2026-12-19", "Asia/Karachi").toISOString()).toBe("2026-12-18T19:00:00.000Z");
    expect(startOfDay("2026-03-29", "Europe/Berlin").toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(startOfDay("2026-03-30", "Europe/Berlin").toISOString()).toBe("2026-03-29T22:00:00.000Z");
  });
  it("shows only what changed, in words", () => {
    expect(auditChanges({ name: "A", autoRenew: true, same: 1 }, { name: "B", autoRenew: false, same: 1 })).toEqual([{ field: "Name", before: "A", after: "B" }, { field: "Auto renew", before: "yes", after: "no" }]);
    expect(auditChanges(null, { amount: "5" })).toEqual([{ field: "Amount", before: null, after: "5" }]);
    expect(auditChanges({ amount: "300.000000", rate: "1.085000", later: [], id: "x" }, { amount: "5000.00", rate: "1.085", id: "y" })).toEqual([{ field: "Amount", before: "300.00", after: "5000.00" }]);
    expect(["invoice.approve", "web_asset.delete", "auth.login_failed", "thing.new_verb"].map(auditLabel)).toEqual(["Approved invoice", "Deleted domain or hosting plan", "Failed to sign in", "Thing: new verb"]);
  });
});

describe("budget alerts", () => {
  it("come once per state, and again when the limit changes", async () => {
    const o = await makeOrg(db, ["owner", "finance_operator", "viewer"]); const me = o.actors.owner!, now = new Date();
    const month = `${now.toISOString().slice(0, 7)}-01`, day = now.toISOString().slice(0, 10);
    const { id } = await createBudget(me, { name: "Tools", scope: "organization", scopeRefId: null, periodType: "monthly", periodStart: month, amount: "100", ownerId: o.actors.finance_operator!.userId });
    expect(await sendBudgetAlerts(db, o.orgId, now)).toBe(0);
    const vendor = await createVendor(me, { name: "Acme", defaultCurrency: "USD" });
    const inv = await createInvoice(me, { vendorId: vendor.id, invoiceNumber: "B-1", invoiceDate: day, dueDate: day, currency: "USD", lines: [{ description: "x", quantity: "1", unitAmount: "150" }] });
    await approveInvoice(me, inv.id);
    expect(await sendBudgetAlerts(db, o.orgId, now)).toBe(2); // the person responsible and the owner, not the viewer
    expect(await sendBudgetAlerts(db, o.orgId, now)).toBe(0);
    const [n] = await db.select().from(s.notifications).where(eq(s.notifications.organizationId, o.orgId));
    expect(n).toMatchObject({ title: "Tools is likely to go over its limit", href: `/budgets/${id}`, type: "budget", emailStatus: "queued" });
    expect(n!.body).toContain("USD 50.00 more than the limit of USD 100.00");
    await changeBudgetLimit(me, id, { amount: "120", from: "current" });
    expect(await sendBudgetAlerts(db, o.orgId, now)).toBe(2);
    await changeBudgetLimit(me, id, { amount: "500", from: "current" });
    expect(await sendBudgetAlerts(db, o.orgId, now)).toBe(0);
  });
});

describe("another organization's records", () => {
  it("can't be opened by id", async () => {
    const a = await makeOrg(db, ["owner"]), b = await makeOrg(db, ["owner"]); const me = a.actors.owner!;
    const vendor = await createVendor(me, { name: "Secret vendor", defaultCurrency: "USD" });
    const invoice = await createInvoice(me, { vendorId: vendor.id, invoiceNumber: "S-1", invoiceDate: "2026-12-01", currency: "USD", lines: [{ description: "x", quantity: "1", unitAmount: "1" }] });
    const sub = await createSubscription(me, { vendorId: vendor.id, name: "Plan", amount: "5", currency: "USD", billingCycle: "monthly", anchorDate: "2027-01-01" } as Parameters<typeof createSubscription>[1]);
    const asset = await createWebAsset(me, { kind: "domain", name: "secret.example.test", status: "active", autoRenew: true, provider: "R", renewalCost: "1", currency: "USD", termMonths: 12, expiresOn: "2027-05-01" });
    const budget = await createBudget(me, { name: "B", scope: "organization", scopeRefId: null, periodType: "annual", periodStart: "2026-01-01", amount: "1", ownerId: null });
    const open = (org: string) => Promise.all([getVendorDetail(org, vendor.id), getInvoiceDetail(org, invoice.id), getSubscriptionDetail(org, sub.id), getWebAsset(org, asset.id), getBudget({ organizationId: org, baseCurrency: "USD" }, budget.id, "2026-12-19")]);
    expect((await open(a.orgId)).every(Boolean)).toBe(true);
    expect((await open(b.orgId)).map((x) => x ?? null)).toEqual([null, null, null, null, null]);
  });
});

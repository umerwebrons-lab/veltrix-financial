import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import type { DB } from "@/db";
import * as s from "@/db/schema";
import type { Actor } from "@/server/domain/common";
import type { SessionContext } from "@/lib/auth/service";
import { addDaysIso, monthStart, todayInTz } from "@/lib/dates";
import { toDecimal } from "@/lib/money";
import type { Change } from "@/lib/month-comparison";
import { addMonthsIso } from "@/lib/periods";
import { approveInvoice, createInvoice } from "@/server/domain/invoices";
import { recordPayment, verifyPayment } from "@/server/domain/payments";
import { createSubscription } from "@/server/domain/subscriptions";
import { createVendor } from "@/server/domain/vendors";
import { forecastEntries, totalOf } from "@/server/finance/spend";
import { sendMonthSummary } from "@/server/month-summary";
import { getMonthComparison, monthParam } from "@/server/queries/month";
import { exportReport } from "@/server/reports/exports";

let db: DB, owner: Actor, admin: Actor, org: { organizationId: string; baseCurrency: string };
let n = 0;
const TODAY = "2026-12-19";

async function pay(vendorId: string, date: string, amount: string, subscriptionId?: string, currency = "USD") {
  const { id } = await createInvoice(owner, { vendorId, subscriptionId, invoiceNumber: `M-${++n}`, invoiceDate: date, dueDate: date, currency, lines: [{ description: "Service", quantity: "1", unitAmount: amount }] });
  await approveInvoice(admin, id);
  await verifyPayment(admin, (await recordPayment(owner, { vendorId, paymentDate: date, currency, amount, method: "card", allocations: [{ invoiceId: id, amount }] })).id);
}
const subscribe = async (vendorId: string, name: string, amount: string, cycle: "monthly" | "annual", anchorDate: string) =>
  (await createSubscription(owner, { vendorId, name, status: "active", renewalMode: "auto", billingCycle: cycle, anchorDate, billingTimezone: "UTC", noticePeriodDays: 0, amount, currency: "USD" })).id;
const brief = (cs: Change[]) => cs.map((c) => [c.label, c.reason, c.delta]);

beforeAll(async () => {
  ({ db } = await createTestDb());
  const o = await makeOrg(db, ["owner", "finance_admin", "viewer"]);
  owner = o.actors.owner!; admin = o.actors.finance_admin!;
  org = { organizationId: o.orgId, baseCurrency: "USD" };
  await db.update(s.organizations).set({ invoicesArrivePaid: false }).where(eq(s.organizations.id, o.orgId));
  const v = (await createVendor(owner, { name: "Zoom", defaultCurrency: "USD" })).id, shop = (await createVendor(owner, { name: "Paper shop", defaultCurrency: "USD" })).id;
  const pro = await subscribe(v, "Zoom Pro", "16", "monthly", "2026-01-05"), phone = await subscribe(v, "Zoom Phone", "8", "monthly", "2026-01-05"), gone = await subscribe(v, "Old tool", "30", "monthly", "2026-01-07"), yearly = await subscribe(v, "Archive", "1200", "annual", "2025-09-20");
  for (const m of ["08", "09"]) await pay(v, `2026-${m}-05`, "14", pro);
  await pay(v, "2026-10-05", "16", pro);
  for (const m of ["08", "09", "10"]) await pay(v, `2026-${m}-05`, "8", phone);
  for (const m of ["08", "09"]) await pay(v, `2026-${m}-07`, "30", gone);
  await db.update(s.subscriptions).set({ status: "cancelled" }).where(eq(s.subscriptions.id, gone));
  await pay(v, "2026-09-20", "1200", yearly);
  await pay(shop, "2026-10-12", "45.50");
});

describe("one month against the month before", () => {
  it("tells price changes, cancellations and new costs from bills that only moved", async () => {
    const c = await getMonthComparison(org, "2026-10-01", TODAY);
    expect(brief(c.changes.up)).toEqual([["Paper shop", "New this month", "45.5"], ["Zoom Pro", "Price or usage went up", "2"]]);
    expect(brief(c.changes.down)).toEqual([["Old tool", "Cancelled", "-30"]]);
    expect(brief(c.changes.timing)).toEqual([["Archive", "Billed every year", "-1200"]]);
    expect(brief(c.changes.same)).toEqual([["Zoom Phone", "", "0"]]);
    expect([c.before, c.now, c.up, c.down, c.timing, c.expected]).toEqual(["1252", "69.5", "47.5", "-30", "-1200", "0"]);
    expect(toDecimal(c.before).plus(c.up).plus(c.down).plus(c.timing).toString()).toBe(c.now);
    // The pace chart ends on the same totals.
    expect([c.pace.before.length, c.pace.before.at(-1)!.total, c.pace.paid.length, c.pace.paid.at(-1)!.total]).toEqual([30, "1252", 31, "69.5"]);
  });

  it("a running month includes what's still expected, and nothing twice", async () => {
    const today = todayInTz("UTC"), month = monthStart(today), end = addDaysIso(addMonthsIso(month, 1), -1);
    const c = await getMonthComparison(org, month, today);
    expect(c.running).toBe(true);
    expect(c.expected).toBe(totalOf(await forecastEntries(org, today, end, today)).toString());
    expect(c.now).toBe(toDecimal(c.paid).plus(c.expected).toString());
    expect(c.pace.paid).toHaveLength(Number(today.slice(8)));
  });

  it("keeps amounts without an exchange rate visible", async () => {
    const euro = (await createVendor(owner, { name: "Euro Cloud", defaultCurrency: "EUR" })).id;
    await pay(euro, "2026-07-03", "40", undefined, "EUR");
    const c = await getMonthComparison(org, "2026-07-01", TODAY);
    expect(c.gaps).toMatchObject([{ currency: "EUR", amount: "40" }]);
    expect(c.changes.up).toEqual([]);
  });

  it("only shows the organization's own money", async () => {
    const o = await makeOrg(db, ["owner"]);
    const c = await getMonthComparison({ organizationId: o.orgId, baseCurrency: "USD" }, "2026-10-01", TODAY);
    expect([c.before, c.now, Object.values(c.changes).flat()]).toEqual(["0", "0", []]);
  });

  it("reads the month from the address safely", () => {
    expect(["2026-11", "2027-01", "2026-13", "x", undefined].map((v) => monthParam(v, TODAY))).toEqual(["2026-11-01", "2026-12-01", "2026-12-01", "2026-12-01", "2026-12-01"]);
  });

  it("exports every service with its reason", async () => {
    const r = await exportReport({ ...owner, ...org, timezone: "UTC", organizationName: "Test" } as unknown as SessionContext, owner, "month", { month: "2026-10" }, "csv");
    expect(r.filename).toBe("veltrix-month-2026-10");
    expect(r.sheets[0]!.rows).toHaveLength(5);
    expect(r.sheets[0]!.rows[1]).toEqual(["Zoom Pro", "Zoom", "Went up", "Price or usage went up", "14.00", "16.00", "0.00", "2.00", "24.00"]);
  });
});

describe("the monthly summary", () => {
  it("goes out once, at the start of the next month, to the people responsible for finance", async () => {
    const id = org.organizationId;
    expect(await sendMonthSummary(db, id, new Date("2026-11-20T09:00:00Z"))).toBe(0);
    expect(await sendMonthSummary(db, id, new Date("2026-11-01T09:00:00Z"))).toBe(2);
    expect(await sendMonthSummary(db, id, new Date("2026-11-02T09:00:00Z"))).toBe(0);
    const [note] = await db.select().from(s.notifications).where(and(eq(s.notifications.userId, owner.userId), eq(s.notifications.type, "system")));
    expect(note).toMatchObject({ title: "October spending: USD 69.50, USD 1,182.50 less than September", href: "/reports/month?month=2026-10", emailStatus: "queued" });
    expect(note!.body).toBe("Costs that went up: Paper shop USD 45.50 (new this month), Zoom Pro USD 2.00 (price or usage went up). Costs that went down: Old tool USD 30.00 (cancelled).");
  });
  it("stays quiet when there was nothing to report", async () => {
    const o = await makeOrg(db, ["owner"]);
    expect(await sendMonthSummary(db, o.orgId, new Date("2026-11-01T09:00:00Z"))).toBe(0);
  });
});

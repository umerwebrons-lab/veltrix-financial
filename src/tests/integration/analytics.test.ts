import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import type { DB } from "@/db";
import * as s from "@/db/schema";
import type { Actor } from "@/server/domain/common";
import type { SessionContext } from "@/lib/auth/service";
import { todayInTz, monthStart, addDaysIso } from "@/lib/dates";
import { addMonthsIso, reportRange } from "@/lib/periods";
import { createVendor } from "@/server/domain/vendors";
import { createReference } from "@/server/domain/reference";
import { createSubscription } from "@/server/domain/subscriptions";
import { approveCreditNote, createCreditNote, recordPayment, recordRefund, reversePayment, setRefundStatus, verifyPayment } from "@/server/domain/payments";
import { approveInvoice, createInvoice } from "@/server/domain/invoices";
import { createWebAsset } from "@/server/domain/web-assets";
import { deleteRate, saveRate } from "@/server/domain/fx";
import { changeBudgetLimit, createBudget, setBudgetArchived, updateBudget, type BudgetInput } from "@/server/domain/budgets";
import { getBudget, listBudgets } from "@/server/queries/budgets";
import { getForecastReport, getSpendReport, listRates, missingRates, type Dimension } from "@/server/queries/reports";
import { billedEntries, forecastEntries, owedEntries, paidEntries, stillExpected, totalOf } from "@/server/finance/spend";
import { exportReport, REPORTS } from "@/server/reports/exports";
import { updateOrganizationSettings } from "@/server/domain/settings";

let db: DB, owner: Actor, admin: Actor, viewer: Actor, operator: Actor, stranger: Actor;
let org: { organizationId: string; baseCurrency: string };
let acme: string, euro: string, sub: string, software: string, hardware: string, sales: string;

const session = (a: Actor): SessionContext => ({ ...a, baseCurrency: "USD", timezone: "UTC", organizationName: "Test org" }) as unknown as SessionContext;
const range = reportRange({ from: "2026-01-01", to: "2026-06-30" }, "2026-12-19");
let n = 0;

/** An approved invoice, paid in full unless `pay` says otherwise. */
async function bill(p: { vendorId: string; date: string; amount: string; currency?: string; categoryId?: string; subscriptionId?: string; pay?: string | null; due?: string }) {
  const currency = p.currency ?? "USD";
  const { id } = await createInvoice(owner, { vendorId: p.vendorId, subscriptionId: p.subscriptionId, categoryId: p.categoryId, invoiceNumber: `A-${++n}`, invoiceDate: p.date, dueDate: p.due ?? p.date, currency, lines: [{ description: "Service", quantity: "1", unitAmount: p.amount }] });
  await approveInvoice(admin, id);
  if (p.pay === null) return { id, payment: null };
  const amount = p.pay ?? p.amount;
  const payment = (await recordPayment(owner, { vendorId: p.vendorId, paymentDate: p.date, currency, amount, method: "card", allocations: [{ invoiceId: id, amount }] })).id;
  await verifyPayment(admin, payment);
  return { id, payment };
}
const rows = async (by: Dimension, basis: "paid" | "billed" = "paid") => (await getSpendReport(org, range, basis, by)).rows.map((r) => [r.label, r.amount, r.share]);

beforeAll(async () => {
  ({ db } = await createTestDb());
  const o = await makeOrg(db, ["owner", "finance_admin", "viewer", "finance_operator"]);
  owner = o.actors.owner!; admin = o.actors.finance_admin!; viewer = o.actors.viewer!; operator = o.actors.finance_operator!;
  // These tests are about separate invoices and payments.
  await db.update(s.organizations).set({ invoicesArrivePaid: false }).where(eq(s.organizations.id, o.orgId));
  stranger = (await makeOrg(db, ["owner"])).actors.owner!;
  org = { organizationId: o.orgId, baseCurrency: "USD" };
  software = (await createReference(owner, "category", { name: "Software" })).id;
  hardware = (await createReference(owner, "category", { name: "Hardware" })).id;
  sales = (await createReference(owner, "department", { name: "Sales" })).id;
  acme = (await createVendor(owner, { name: "Acme", defaultCurrency: "USD", defaultCategoryId: software })).id;
  euro = (await createVendor(owner, { name: "Euro Cloud", defaultCurrency: "EUR" })).id;
  sub = (await createSubscription(owner, { vendorId: acme, name: "Acme Pro", status: "active", renewalMode: "auto", billingCycle: "monthly", departmentId: sales,
    anchorDate: "2026-01-10", billingTimezone: "UTC", noticePeriodDays: 0, amount: "50", currency: "USD" })).id;

  await bill({ vendorId: acme, date: "2026-01-10", amount: "100", subscriptionId: sub }); // vendor's default category
  const mixed = await bill({ vendorId: acme, date: "2026-02-10", amount: "200", categoryId: hardware });
  await bill({ vendorId: euro, date: "2026-03-01", amount: "300", currency: "EUR" });
  // A payment for more than its invoice: the rest isn't matched to anything yet.
  const part = await createInvoice(owner, { vendorId: acme, categoryId: hardware, invoiceNumber: "PART", invoiceDate: "2026-04-01", currency: "USD", lines: [{ description: "x", quantity: "1", unitAmount: "60" }] });
  await approveInvoice(admin, part.id);
  const over = (await recordPayment(owner, { vendorId: acme, paymentDate: "2026-04-02", currency: "USD", amount: "90", method: "wire", allocations: [{ invoiceId: part.id, amount: "60" }] })).id;
  await verifyPayment(admin, over);
  // Counted nowhere: not verified, or reversed.
  await recordPayment(owner, { vendorId: acme, paymentDate: "2026-04-03", currency: "USD", amount: "999", method: "wire", allocations: [] });
  const bounced = await bill({ vendorId: acme, date: "2026-04-04", amount: "888" });
  await reversePayment(admin, bounced.payment!, "Card disputed");
  // 45 back on the 90: 30 for hardware, 15 for the unmatched part.
  const refund = await recordRefund(owner, over, { amount: "45", refundDate: "2026-05-01" });
  await setRefundStatus(admin, refund.id, "confirmed");
  await recordRefund(owner, mixed.payment!, { amount: "10", refundDate: "2026-05-02" }); // still pending
});

describe("spend", () => {
  it("counts verified payments minus confirmed refunds, by payment date", async () => {
    const r = await getSpendReport(org, range, "paid", "vendor");
    expect(r.total).toBe("345"); // 100 + 200 + 90 − 45
    expect(r.back).toBe("45");
    expect(r.months.map((m) => m.amount)).toEqual(["100", "200", "0", "90", "-45", "0"]);
    expect(r.gaps).toEqual([{ currency: "EUR", amount: "300", count: 1, since: "2026-03-01" }]);
    expect(r.change).toBeNull();
  });

  it("adds up to the same total in every breakdown", async () => {
    expect(await rows("vendor")).toEqual([["Acme", "345", "100.0"], ["Euro Cloud", "0", "0.0"]]);
    expect(await rows("category")).toEqual([["Hardware", "230", "66.7"], ["Software", "115", "33.3"], ["No category", "0", "0.0"]]);
    expect(await rows("subscription")).toEqual([["Not linked to a subscription", "245", "71.0"], ["Acme Pro", "100", "29.0"]]);
    expect(await rows("department")).toEqual([["No department", "245", "71.0"], ["Sales", "100", "29.0"]]);
    for (const by of ["vendor", "category", "subscription", "department", "month"] as const) {
      const r = await getSpendReport(org, range, "paid", by);
      expect(r.rows.reduce((t, x) => t + Number(x.amount), 0), by).toBe(345);
    }
  });

  it("shows what was billed separately, minus approved credit notes", async () => {
    const cn = await createCreditNote(owner, { vendorId: acme, issueDate: "2026-06-01", currency: "USD", amount: "20", reason: "Outage" });
    expect((await getSpendReport(org, range, "billed", "vendor")).total).toBe("1248"); // 100 + 200 + 60 + 888
    await approveCreditNote(admin, cn.id);
    const r = await getSpendReport(org, range, "billed", "month");
    expect(r.total).toBe("1228");
    expect(r.months.at(-1)).toMatchObject({ label: "June 2026", amount: "-20" });
  });

  it("compares with the same stretch before", async () => {
    const r = await getSpendReport(org, reportRange({ from: "2026-02-01", to: "2026-02-28" }, "2026-12-19"), "paid", "vendor");
    expect([r.total, r.previous, r.change]).toEqual(["200", "100", "100"]);
  });

  it("never shows another organization's money", async () => {
    const theirs = { organizationId: stranger.organizationId, baseCurrency: "USD" };
    for (const load of [paidEntries, billedEntries]) expect(await load(theirs, "2000-01-01", "2100-01-01")).toEqual([]);
    expect(await owedEntries(theirs, "2100-01-01", "2026-12-19")).toEqual([]);
    expect(await forecastEntries(theirs, "2000-01-01", "2100-01-01", "2026-12-19")).toEqual([]);
  });
});

describe("exchange rates", () => {
  it("are asked for, entered, corrected and used from their date on", async () => {
    expect(await missingRates(org, "2026-12-19")).toEqual([{ currency: "EUR", since: "2026-03-01", firstRate: null }]);
    await saveRate(admin, { currency: "eur", rate: "1.30", date: "2026-03-02" });
    expect(await missingRates(org, "2026-12-19")).toEqual([{ currency: "EUR", since: "2026-03-01", firstRate: "2026-03-02" }]); // a day too late
    expect((await getSpendReport(org, range, "paid", "vendor")).gaps).toHaveLength(1);
    await saveRate(admin, { currency: "EUR", rate: "1.10", date: "2026-02-15" });
    expect(await missingRates(org, "2026-12-19")).toEqual([]);
    const r = await getSpendReport(org, range, "paid", "vendor");
    expect(r.total).toBe("675"); // 345 + 300 × 1.10
    expect(r.conversions).toEqual([{ currency: "EUR", rate: "1.1", date: "2026-02-15", original: "300", converted: "330" }]);
    expect(await saveRate(admin, { currency: "EUR", rate: "1.085", date: "2026-02-15" })).toEqual({ corrected: true });
    expect((await getSpendReport(org, range, "paid", "vendor")).total).toBe("670.5");
    const audit = await db.select().from(s.auditEvents).where(and(eq(s.auditEvents.action, "fx_rate.correct"), eq(s.auditEvents.organizationId, org.organizationId)));
    expect(audit[0]?.before).toMatchObject({ rate: "1.1000000000" });
    expect(await listRates(org.organizationId)).toHaveLength(2);
  });

  it.each([[{ rate: "0" }, /above 0/], [{ rate: "-1" }, /above 0/], [{ rate: "1,08" }, /above 0/], [{ rate: "abc" }, /above 0/], [{ currency: "USD" }, /base currency/], [{ currency: "XYZ" }, /currency/i],
    [{ date: "2099-01-01" }, /future/], [{ date: "" }, /date/]])("refuses %j", async (patch, message) => {
    await expect(saveRate(admin, { currency: "GBP", rate: "1.25", date: "2026-01-01", ...patch })).rejects.toThrow(message);
  });

  it("can be changed by finance admins only, in their own organization", async () => {
    for (const a of [viewer, operator]) await expect(saveRate(a, { currency: "GBP", rate: "1.25", date: "2026-01-01" })).rejects.toThrow(/permission/);
    const [rate] = await listRates(org.organizationId);
    await expect(deleteRate(stranger, rate!.id)).rejects.toThrow(/doesn't exist/);
    await expect(deleteRate(operator, rate!.id)).rejects.toThrow(/permission/);
  });

  it("lock the base currency", async () => {
    const o = await makeOrg(db, ["owner"]); const me = o.actors.owner!;
    await saveRate(me, { currency: "EUR", rate: "1.1", date: "2026-01-01" });
    await expect(updateOrganizationSettings(me, { name: "X", baseCurrency: "GBP", timezone: "UTC", requireMfa: true, invoicesArrivePaid: true })).rejects.toThrow(/can't change/);
  });
});

describe("forecast", () => {
  it("holds expected renewals only, including domains and hosting", async () => {
    const today = todayInTz("UTC");
    await createWebAsset(owner, { kind: "domain", name: "forecast.example.test", status: "active", autoRenew: true, provider: "Registrar One", renewalCost: "12", currency: "USD", termMonths: 12, expiresOn: addDaysIso(today, 20) });
    const r = await getForecastReport(org, 3, "subscription", today);
    expect(r.rows.map((x) => [x.label, x.count])).toEqual([["Acme Pro", 3], ["forecast.example.test", 1]]);
    expect(r.total).toBe("162");
    expect((await getForecastReport(org, 3, "category", today)).rows.map((x) => x.label)).toEqual(["Software", "Domains and hosting"]);
    expect((await getForecastReport(org, 3, "vendor", today)).rows.map((x) => x.label)).toEqual(["Acme", "Registrar One"]);
    // None of it counts as spend.
    expect((await getSpendReport(org, reportRange({ range: "month" }, today), "paid", "vendor")).total).toBe("0");
  });

  it("uses the latest rate for future dates, and reports dates that passed without an invoice", async () => {
    const today = todayInTz("UTC");
    const later = await createWebAsset(owner, { kind: "hosting", name: "Euro hosting", status: "active", autoRenew: true, provider: "Host", renewalCost: "100", currency: "EUR", termMonths: 12, expiresOn: addDaysIso(today, 40) });
    const e = (await forecastEntries(org, today, addDaysIso(today, 60), today)).find((x) => x.sourceId === later.id)!;
    expect([e.base?.toString(), e.rate?.date]).toEqual(["130", "2026-03-02"]);
    await db.delete(s.webAssets).where(eq(s.webAssets.id, later.id));
    const [next] = await db.select().from(s.renewalOccurrences).where(and(eq(s.renewalOccurrences.subscriptionId, sub), stillExpected)).limit(1);
    await db.insert(s.renewalOccurrences).values({ ...next!, id: undefined, scheduledDate: addDaysIso(today, -3) });
    expect((await getForecastReport(org, 3, "vendor", today)).withoutInvoice).toBe(1);
    await db.delete(s.renewalOccurrences).where(and(eq(s.renewalOccurrences.subscriptionId, sub), eq(s.renewalOccurrences.scheduledDate, addDaysIso(today, -3))));
  });
});

describe("budgets", () => {
  const today = todayInTz("UTC"), month = monthStart(today);
  const make = (p: Partial<BudgetInput>, a = admin) => createBudget(a, { name: "Software", scope: "category", scopeRefId: software, periodType: "monthly", periodStart: addMonthsIso(month, -2), amount: "120", ...p });
  const status = async (id: string) => (await listBudgets(org, today)).find((b) => b.budget.id === id)!;

  it("adds up what's spent, owed and expected in the current period", async () => {
    const { id } = await make({});
    const year = (await make({ name: "Everything", scope: "organization", periodType: "annual", periodStart: `${today.slice(0, 4)}-01-01`, amount: "100000" })).id;
    const before = await status(id);
    // The invoice whose card payment was reversed is owed again, so it counts until it's paid.
    expect([before.period.start, before.spent, before.owed, before.health]).toEqual([month, "0", "888", "at_risk"]);
    await bill({ vendorId: acme, date: month, amount: "70" });
    await bill({ vendorId: acme, date: month, amount: "30", pay: "10", due: month }); // 20 still owed
    const now = await status(id);
    expect([now.spent, now.owed]).toEqual(["80", "908"]);
    expect(now.projected).toBe(String(988 + Number(now.expected)));
    expect(now.left).toBe(String(120 - 988 - Number(now.expected)));
    await bill({ vendorId: acme, date: month, amount: "500", categoryId: hardware }); // another category
    expect((await status(id)).spent).toBe("80");
    expect(Number((await status(year)).spent)).toBeGreaterThanOrEqual(580);
    await bill({ vendorId: acme, date: month, amount: "45" });
    expect((await status(id)).health).toBe("over");
  });

  it("changes the limit from this or the next period, and leaves history alone", async () => {
    const { id } = await make({ name: "Acme", scope: "vendor", scopeRefId: acme, amount: "1000" });
    await changeBudgetLimit(admin, id, { amount: "2000", from: "next" });
    expect((await status(id)).limit).toBe("1000.000000");
    expect((await getBudget(org, id, today))!.nextChange).toEqual({ effectiveFrom: addMonthsIso(month, 1), amount: "2000.000000" });
    await changeBudgetLimit(admin, id, { amount: "1500", from: "current" });
    const b = (await getBudget(org, id, today))!;
    expect(b.history.map((h) => [h.period.start, Number(h.limit)])).toEqual([[addMonthsIso(month, -2), 1000], [addMonthsIso(month, -1), 1000], [month, 1500]]);
    expect(b.nextChange).toBeNull(); // replaced by the newer decision
    expect(b.entries.length).toBeGreaterThan(0);
  });

  it("allows one running budget per thing and period, and can be stopped and restarted", async () => {
    await expect(make({ name: "Again" })).rejects.toThrow(/already a running budget/);
    await make({ name: "Software per quarter", periodType: "quarterly" });
    const { id } = await make({ name: "Sales", scope: "department", scopeRefId: sales });
    await setBudgetArchived(admin, id, true);
    expect((await listBudgets(org, today)).some((b) => b.budget.id === id)).toBe(false);
    expect((await listBudgets(org, today, { stopped: true })).map((b) => b.budget.id)).toEqual([id]);
    await expect(changeBudgetLimit(admin, id, { amount: "1", from: "current" })).rejects.toThrow(/stopped/);
    const replacement = await make({ name: "Sales 2", scope: "department", scopeRefId: sales });
    await expect(setBudgetArchived(admin, id, false)).rejects.toThrow(/already a running budget/);
    await setBudgetArchived(admin, replacement.id, true);
    await setBudgetArchived(admin, id, false);
    expect((await status(id)).budget.periodEnd).toBeNull();
  });

  it.each([[{ name: " " }, /name/], [{ amount: "0" }, /above 0/], [{ amount: "x" }, /above 0/], [{ scope: "planet" }, /covers/], [{ scopeRefId: null }, /Choose the category/], [{ periodType: "toString" }, /monthly/],
    [{ periodStart: "2026-01-15" }, /first day/], [{ periodStart: "" }, /month it starts/], [{ scopeRefId: "00000000-0000-0000-0000-000000000000" }, /not found/]] as [Partial<BudgetInput>, RegExp][])("refuses %j", async (patch, message) => {
    await expect(make({ periodType: "annual", ...patch })).rejects.toThrow(message);
  });

  it("needs permission and stays inside the organization", async () => {
    const { id } = await make({ name: "Hardware", scopeRefId: hardware });
    await expect(make({}, operator)).rejects.toThrow(/permission/);
    await expect(createBudget(stranger, { name: "X", scope: "vendor", scopeRefId: acme, periodType: "monthly", periodStart: month, amount: "1" })).rejects.toThrow(/Vendor not found/);
    for (const call of [updateBudget(stranger, id, { name: "Mine" }), changeBudgetLimit(stranger, id, { amount: "1", from: "current" }), setBudgetArchived(stranger, id, true)]) await expect(call).rejects.toThrow(/not found/);
    await expect(updateBudget(admin, id, { name: "Hardware", ownerId: stranger.userId })).rejects.toThrow(/active member/);
    expect(await getBudget({ organizationId: stranger.organizationId, baseCurrency: "USD" }, id, today)).toBeNull();
  });
});

describe("exports", () => {
  it("match the page, and leave a trace", async () => {
    const { sheets, filename } = await exportReport(session(owner), owner, "spend", { from: "2026-01-01", to: "2026-06-30", by: "category" }, "xlsx");
    expect(filename).toBe("veltrix-paid-by-category-2026-01-01-to-2026-06-30");
    expect(sheets.map((x) => x.name)).toEqual(["Paid by category", "Payments", "About"]);
    expect(sheets[0]!.rows[0]).toEqual(["No category", "325.50", "48.5", 1, ""]);
    expect(sheets[1]!.rows.find((r) => r[7] === "EUR")).toEqual(["2026-03-01", "Payment", "Euro Cloud", expect.stringMatching(/^A-/), undefined, undefined, undefined, "EUR", "300.00", "325.50", "1.085", "2026-02-15"]);
    const [e] = await db.select().from(s.auditEvents).where(and(eq(s.auditEvents.action, "report.export"), eq(s.auditEvents.actorId, owner.userId)));
    expect(e).toMatchObject({ resourceId: "spend", after: { format: "xlsx", file: filename, rows: 3 } });
  });

  it("work for every report, and only with permission", async () => {
    for (const r of REPORTS) {
      const { sheets } = await exportReport(session(owner), owner, r, {}, "csv");
      for (const sh of sheets) for (const row of sh.rows) expect(row.length, `${r}: ${sh.name}`).toBeLessThanOrEqual(sh.columns.length);
      await expect(exportReport(session(viewer), viewer, r, {}, "csv")).rejects.toThrow(/permission/);
    }
  });

  it("are limited per hour", async () => {
    await db.insert(s.rateLimits).values({ key: `export:${operator.userId}`, count: 60, windowStart: new Date() });
    await expect(exportReport(session(operator), operator, "domains", {}, "csv")).rejects.toThrow(/60 files an hour/);
  });
});

it("totals are exact decimals", async () => {
  expect(totalOf(await paidEntries(org, "2026-01-01", "2026-02-28")).toFixed(2)).toBe("300.00");
});

import { describe, expect, it } from "vitest";
import { compareMonths, compareService, type CompareEntry, type Months, type Service, type ServiceInfo } from "@/lib/month-comparison";
import { toDecimal } from "@/lib/money";
import { renewalWindow } from "@/lib/renewal-window";

const M: Months = { month: "2026-12-01", previous: "2026-11-01", running: true, currency: "USD" };
const DONE: Months = { ...M, running: false };
let n = 0;
const e = (amount: string, o: Partial<CompareEntry> = {}): CompareEntry => ({ amount: toDecimal(amount), base: toDecimal(amount), currency: "USD", kind: "payment", bill: `b${++n}`, ...o });
const MONTHLY: ServiceInfo = { everyMonths: 1, state: "active", startedOn: "2025-01-01", missedOn: null, asset: false };
const ONE_OFF: ServiceInfo = { everyMonths: null, state: null, startedOn: null, missedOn: null, asset: false };
const svc = (o: Partial<Service>): Service => ({ key: `k${++n}`, label: "Zoom", vendor: null, href: null, info: MONTHLY, before: [], paid: [], expected: [], seen: true, ...o });
const result = (o: Partial<Service>, m = M) => { const c = compareService(svc(o), m); return [c.direction, c.reason, c.delta, c.perYear]; };

describe("why a service costs more or less than last month", () => {
  it.each<[string, Partial<Service>, unknown[], Months?]>([
    ["price went up", { before: [e("10")], paid: [e("12")] }, ["up", "Price or usage went up", "2", "24"]],
    ["price went down", { before: [e("12")], paid: [e("10")] }, ["down", "Price or usage went down", "-2", "-24"]],
    ["unchanged", { before: [e("12")], paid: [e("12")] }, ["same", "", "0", null]],
    ["still to come counts, so it's no saving", { before: [e("12")], expected: [e("12", { kind: "renewal" })] }, ["same", "", "0", null]],
    ["new subscription", { seen: false, info: { ...MONTHLY, startedOn: "2026-12-03" }, paid: [e("20")] }, ["up", "New this month", "20", "240"]],
    ["cancelled", { info: { ...MONTHLY, state: "ended" }, before: [e("20")] }, ["down", "Cancelled", "-20", "-240"]],
    ["paused: no yearly saving promised", { info: { ...MONTHLY, state: "paused" }, before: [e("20")] }, ["down", "Paused", "-20", null]],
    ["yearly bill paid last month", { info: { ...MONTHLY, everyMonths: 12 }, before: [e("900")] }, ["timing", "Billed every year", "-900", null]],
    ["yearly bill this month", { info: { ...MONTHLY, everyMonths: 12 }, paid: [e("900")] }, ["timing", "Billed every year", "900", null]],
    ["a brand-new yearly subscription is a new cost", { seen: false, info: { ...MONTHLY, everyMonths: 12, startedOn: "2026-12-01" }, paid: [e("900")] }, ["up", "New this month", "900", null]],
    ["billing date passed, nobody added the invoice", { info: { ...MONTHLY, missedOn: "2026-12-10" }, before: [e("20")] }, ["timing", "Due 10 Dec, no invoice added yet", "-20", null]],
    ["two bills in one month", { before: [e("20")], paid: [e("20"), e("20")] }, ["timing", "2 bills, 1 in November", "20", null]],
    ["one bill paid in two parts isn't two bills", { before: [e("20")], paid: [e("12", { bill: "x" }), e("10", { bill: "x" })] }, ["up", "Price or usage went up", "2", "24"]],
    ["refund", { before: [e("20")], paid: [e("20"), e("-5", { kind: "refund" })] }, ["down", "Refund of USD 5.00", "-5", null]],
    ["exchange rate", { before: [e("10", { currency: "EUR", base: toDecimal("11") })], paid: [e("10", { currency: "EUR", base: toDecimal("12") })] }, ["up", "The EUR exchange rate moved", "1", null]],
    ["no rate yet", { before: [e("10")], paid: [e("10", { currency: "EUR", base: null })] }, ["timing", "Part of it has no exchange rate yet", "-10", null]],
    ["one-off purchase, month still running", { info: ONE_OFF, before: [e("50")] }, ["timing", "Nothing paid yet this month", "-50", null]],
    ["one-off purchase, month over", { info: ONE_OFF, before: [e("50")] }, ["down", "Nothing was paid in December", "-50", null], DONE],
    ["domain renewal", { seen: false, info: { ...ONE_OFF, everyMonths: 12, asset: true }, expected: [e("15")] }, ["timing", "Renews every year", "15", null]],
  ])("%s", (_, service, expected, m) => { expect(result(service, m)).toEqual(expected); });

  it("adds up exactly: before + up + down + timing = now", () => {
    const c = compareMonths([
      svc({ before: [e("10.10")], paid: [e("12.35")] }), svc({ before: [e("0.20")], paid: [e("0.10")] }), svc({ info: { ...MONTHLY, everyMonths: 12 }, before: [e("900.01")] }),
      svc({ seen: false, info: { ...MONTHLY, startedOn: "2026-12-01" }, expected: [e("7.77")] }), svc({ before: [e("5")], paid: [e("5")] }),
    ], M);
    expect(toDecimal(c.before).plus(c.up).plus(c.down).plus(c.timing).toString()).toBe(c.now);
    expect([c.now, c.up, c.down, c.timing]).toEqual(["25.22", "10.02", "-0.1", "-900.01"]);
    expect(c.changes.same).toHaveLength(1);
  });
});

describe("renewal filters", () => {
  it.each([
    ["week", "2026-12-28", ["2026-12-28", "2027-01-04"]], ["month", "2026-12-19", ["2026-12-19", "2026-12-31"]], ["next", "2026-12-19", ["2027-01-01", "2027-01-31"]],
    ["next", "2027-01-31", ["2027-02-01", "2027-02-28"]], ["month", "2028-02-29", ["2028-02-29", "2028-02-29"]],
  ] as const)("%s on %s", (f, today, range) => { expect(renewalWindow(f, today)).toEqual(range); });
});

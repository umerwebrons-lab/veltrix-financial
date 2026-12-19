import { describe, expect, it } from "vitest";
import { toDecimal } from "@/lib/money";
import { addMonthsIso, monthsIn, nthPeriod, periodIndex, periodLabel, reportRange } from "@/lib/periods";
import { budgetHealth, currentPeriod, limitFor } from "@/server/finance/budget";
import { RateBook } from "@/server/finance/fx";
import { splitAmount } from "@/server/finance/spend";

describe("periods", () => {
  it("moves by months without skipping short ones", () => {
    expect(addMonthsIso("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsIso("2028-02-29", 12)).toBe("2029-02-28");
    expect(addMonthsIso("2026-01-15", -13)).toBe("2024-12-15");
  });
  it("finds the period a date belongs to, also in a fiscal year", () => {
    expect(nthPeriod("2026-04-01", "annual", 0)).toEqual({ start: "2026-04-01", end: "2027-03-31" });
    expect(["2026-03-31", "2026-04-01", "2027-03-31", "2027-04-01"].map((d) => periodIndex("2026-04-01", "annual", d))).toEqual([-1, 0, 0, 1]);
    expect(nthPeriod("2026-01-01", "quarterly", periodIndex("2026-01-01", "quarterly", "2026-12-19"))).toEqual({ start: "2026-10-01", end: "2026-12-31" });
    expect(periodLabel({ start: "2026-12-01", end: "2026-12-31" })).toBe("December 2026");
    expect(periodLabel({ start: "2026-01-01", end: "2026-12-31" })).toBe("2026");
    expect(periodLabel({ start: "2026-10-01", end: "2026-12-31" })).toBe("Oct – Dec 2026");
    expect(periodLabel({ start: "2026-04-01", end: "2027-03-31" })).toBe("Apr 2026 – Mar 2027");
  });
  it("compares a report range with the same stretch before it", () => {
    const t = "2026-12-19";
    expect(reportRange({}, t)).toEqual({ key: "12m", from: "2026-01-01", to: t, prevFrom: "2025-01-01", prevTo: "2025-12-19" });
    expect(reportRange({ range: "month" }, t)).toMatchObject({ from: "2026-12-01", prevFrom: "2026-11-01", prevTo: "2026-11-19" });
    expect(reportRange({ range: "quarter" }, "2026-11-30")).toMatchObject({ from: "2026-10-01", prevFrom: "2026-07-01", prevTo: "2026-08-30" });
    expect(reportRange({ range: "last-year" }, t)).toMatchObject({ from: "2025-01-01", to: "2025-12-31", prevTo: "2024-12-31" });
    expect(reportRange({ from: "2026-03-10", to: "2026-03-19" }, t)).toEqual({ key: "custom", from: "2026-03-10", to: "2026-03-19", prevFrom: "2026-02-28", prevTo: "2026-03-09" });
    for (const bad of [{ from: "2026-03-10", to: "2026-03-01" }, { from: "2026-02-30", to: "2026-03-01" }, { from: "'; --", to: "2026-03-01" }, { from: "1900-01-01", to: "2099-01-01" }]) expect(reportRange(bad, t).key).toBe("12m");
    expect(monthsIn("2026-11-20", "2027-01-02")).toEqual(["2026-11-01", "2026-12-01", "2027-01-01"]);
  });
});

describe("exchange rates", () => {
  const book = new RateBook("USD", [{ currency: "EUR", rate: "1.20", date: "2026-06-01" }, { currency: "EUR", rate: "1.10", date: "2026-01-01" }]);
  it("uses the rate in force on the day, and nothing when there was none", () => {
    expect(book.convert("100", "EUR", "2026-05-31")?.amount.toString()).toBe("110");
    expect(book.convert("100", "EUR", "2026-06-01")?.amount.toString()).toBe("120");
    expect(book.convert("100", "EUR", "2025-12-31")).toBeNull();
    expect(book.convert("100", "GBP", "2026-06-01")).toBeNull();
    expect(book.convert("100", "USD", "2020-01-01")).toMatchObject({ rate: null });
  });
});

describe("budgets", () => {
  it("splits amounts without losing a cent", () => {
    expect(splitAmount(toDecimal("100"), ["1", "1", "1"].map(toDecimal), "USD").map(String)).toEqual(["33.33", "33.33", "33.34"]);
    expect(splitAmount(toDecimal("10"), [toDecimal("5")], "JPY").map(String)).toEqual(["10"]);
  });
  it("keeps the limit each period had", () => {
    const changes = [{ effectiveFrom: "2026-06-01", amount: "200" }, { effectiveFrom: "2026-03-01", amount: "150" }];
    expect(["2026-01-01", "2026-03-01", "2026-05-01", "2026-06-01", "2026-12-01"].map((d) => limitFor({ amount: "100" }, changes, d))).toEqual(["100", "150", "150", "200", "200"]);
  });
  it("shows the last period of a stopped budget and the first of a future one", () => {
    const b = { periodStart: "2026-01-01", periodEnd: null, periodType: "monthly" as const };
    expect(currentPeriod(b, "2026-12-19").period.start).toBe("2026-12-01");
    expect(currentPeriod({ ...b, periodEnd: "2026-03-31" }, "2026-12-19").period.start).toBe("2026-03-01");
    expect(currentPeriod({ ...b, periodStart: "2027-04-01" }, "2026-12-19").period.start).toBe("2027-04-01");
  });
  it("warns before the limit is passed, not only after", () => {
    const h = (spent: string, projected: string) => budgetHealth("100", toDecimal(spent), toDecimal(projected));
    expect([h("50", "100"), h("50", "100.01"), h("100", "100"), h("100.01", "100.01")]).toEqual(["on_track", "at_risk", "on_track", "over"]);
  });
});

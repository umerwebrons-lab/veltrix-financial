import { describe, expect, it } from "vitest";
import { occurrenceDate, firstIndexFrom, occurrencesBetween, reminderLeads, decisionLeadDays, dueLead, type Interval } from "@/server/renewals/recurrence";
import { planOccurrences, type PlanPrice, type PlanSubscription, type PlanTerm } from "@/server/renewals/plan";
import { dueReminders, reminderText, type ReminderFacts } from "@/server/renewals/reminders";
import { addDaysIso } from "@/lib/dates";

const m = (count = 1): Interval => ({ unit: "month", count });
const seq = (anchor: string, every: Interval, n: number) => Array.from({ length: n }, (_, i) => occurrenceDate(anchor, every, i));

describe("billing dates", () => {
  it("clamps to month end without drifting", () => {
    expect(seq("2027-01-31", m(), 5)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    expect(seq("2026-11-30", m(3), 4)).toEqual(["2026-11-30", "2027-02-28", "2027-05-30", "2027-08-30"]);
  });
  it("handles leap days", () => {
    expect(seq("2028-01-31", m(), 2)[1]).toBe("2028-02-29");
    expect(seq("2028-02-29", { unit: "year", count: 1 }, 5)).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });
  it("counts days and weeks across daylight-saving changes and year ends", () => {
    expect(seq("2027-03-13", { unit: "day", count: 1 }, 3)).toEqual(["2027-03-13", "2027-03-14", "2027-03-15"]);
    expect(seq("2026-12-24", { unit: "week", count: 2 }, 3)).toEqual(["2026-12-24", "2027-01-07", "2027-01-21"]);
  });
  it("finds the first date on or after a day, for every interval and offset", () => {
    for (const every of [m(), m(3), m(6), { unit: "year", count: 1 }, { unit: "year", count: 3 }, { unit: "week", count: 1 }, { unit: "day", count: 10 }] as Interval[]) {
      for (const anchor of ["2020-01-31", "2020-02-29", "2021-06-15"]) {
        for (let d = 0; d < 1500; d += 37) {
          const from = addDaysIso("2019-12-01", d);
          const n = firstIndexFrom(anchor, every, from);
          expect(occurrenceDate(anchor, every, n) >= from).toBe(true);
          if (n > 0) expect(occurrenceDate(anchor, every, n - 1) < from).toBe(true);
        }
      }
    }
  });
  it("gives each date a period that ends the day before the next one", () => {
    expect(occurrencesBetween("2026-10-26", m(), "2026-12-19", "2027-02-01")).toEqual([
      { date: "2026-12-26", periodEnd: "2027-01-25" }, { date: "2027-01-26", periodEnd: "2027-02-25" },
    ]);
  });
});

const term = (o: Partial<PlanTerm> = {}): PlanTerm => ({ id: "t1", intervalUnit: "month", intervalCount: 1, anchorDate: "2026-12-10", noticePeriodDays: 5, effectiveFrom: "2026-12-10", effectiveTo: null, ...o });
const price = (o: Partial<PlanPrice> = {}): PlanPrice => ({ amount: "50.00", currencyCode: "USD", effectiveFrom: "2026-12-10", effectiveTo: null, ...o });
const sub = (o: Partial<PlanSubscription> = {}): PlanSubscription => ({ status: "active", trialEndDate: null, resumeDate: null, cancellationEffectiveDate: null, ...o });
const dates = (s: PlanSubscription, t = [term()], p = [price()], from = "2026-12-01", to = "2027-03-31") => planOccurrences(s, t, p, from, to).map((o) => o.scheduledDate);

describe("planning", () => {
  it("sets the cancellation deadline and uses the price in force on each date", () => {
    const plan = planOccurrences(sub(), [term()], [price({ effectiveTo: "2027-01-31" }), price({ amount: "60.00", effectiveFrom: "2027-02-01" })], "2026-12-01", "2027-02-28");
    expect(plan.map((o) => [o.scheduledDate, o.noticeDeadline, o.expectedAmount])).toEqual([
      ["2026-12-10", "2026-12-05", "50.00"], ["2027-01-10", "2027-01-05", "50.00"], ["2027-02-10", "2027-02-05", "60.00"],
    ]);
  });
  it("doesn't forecast a date without a known price", () => {
    expect(dates(sub(), [term()], [price({ effectiveFrom: "2027-02-01" })])).toEqual(["2027-02-10", "2027-03-10"]);
  });
  it("starts billing when a trial ends", () => {
    expect(dates(sub({ status: "trial", trialEndDate: "2027-01-15" }))).toEqual(["2027-01-15", "2027-02-15", "2027-03-15"]);
    expect(dates(sub({ status: "trial", trialEndDate: "2026-12-05" }))[0]).toBe("2026-12-10");
  });
  it("pauses, resumes, cancels and ends", () => {
    expect(dates(sub({ status: "paused" }))).toEqual([]);
    expect(dates(sub({ status: "paused", resumeDate: "2027-02-01" }))).toEqual(["2027-02-10", "2027-03-10"]);
    expect(dates(sub({ status: "cancelled", cancellationEffectiveDate: "2027-01-09" }))).toEqual(["2026-12-10"]);
    expect(dates(sub({ status: "expired" }))).toEqual([]);
    expect(dates(sub({ status: "archived", cancellationEffectiveDate: "2027-03-01" }))).toEqual([]);
  });
  it("hands over from old terms to new ones", () => {
    const terms = [term({ effectiveTo: "2027-01-31" }), term({ id: "t2", intervalUnit: "year", anchorDate: "2027-02-01", effectiveFrom: "2027-02-01" })];
    expect(planOccurrences(sub(), terms, [price()], "2026-12-01", "2027-12-31").map((o) => [o.termId, o.scheduledDate])).toEqual([
      ["t1", "2026-12-10"], ["t1", "2027-01-10"], ["t2", "2027-02-01"],
    ]);
  });
});

describe("reminders", () => {
  it("scales lead times to the billing cycle", () => {
    expect(reminderLeads({ unit: "year", count: 1 })).toEqual([30, 7, 1]);
    expect(reminderLeads(m())).toEqual([7, 1]);
    expect(reminderLeads({ unit: "week", count: 1 })).toEqual([1]);
    expect(reminderLeads({ unit: "day", count: 1 })).toEqual([]);
    expect([decisionLeadDays(m(3)), decisionLeadDays(m()), decisionLeadDays({ unit: "day", count: 1 })]).toEqual([30, 7, 0]);
  });
  it("sends only the tightest reminder that applies, so catching up never sends two", () => {
    expect([31, 30, 12, 7, 5, 1, 0, -1].map((d) => dueLead([30, 7, 1], d))).toEqual([null, 30, 30, 7, 7, 1, 1, null]);
  });
  const facts = (o: Partial<ReminderFacts> = {}): ReminderFacts => ({
    subscription: "Atlas CRM", vendor: "Northwind", amount: "1200.00", currency: "USD", scheduledDate: "2027-01-31", noticeDeadline: "2027-01-01",
    noticeDays: 30, every: { unit: "year", count: 1 }, trial: false, awaiting: false, deferToDate: null, ...o,
  });
  it("reminds about the deadline, then about the billing date", () => {
    expect(dueReminders(facts(), "2026-12-19")).toEqual(["notice_30d"]);
    expect(dueReminders(facts(), "2026-12-31")).toEqual(["notice_1d"]);
    expect(dueReminders(facts(), "2027-01-01")).toEqual(["notice_1d", "renewal_30d"]);
    expect(dueReminders(facts(), "2027-01-25")).toEqual(["renewal_7d"]);
  });
  it("doesn't send two near-identical reminders when the deadline is close to the billing date", () => {
    const f = facts({ every: m(), scheduledDate: "2026-12-26", noticeDeadline: "2026-12-25", noticeDays: 1 });
    expect(dueReminders(f, "2026-12-19")).toEqual(["notice_7d"]);
    expect(dueReminders(f, "2026-12-26")).toEqual([]);
    expect(dueReminders(facts({ every: m(), scheduledDate: "2026-12-26", noticeDeadline: "2026-12-26", noticeDays: 0 }), "2026-12-19")).toEqual(["renewal_7d"]);
  });
  it("comes back on the day a decision was put off to", () => {
    expect(dueReminders(facts({ deferToDate: "2026-12-10", scheduledDate: "2027-06-30", noticeDeadline: "2027-06-01" }), "2026-12-19")).toEqual(["defer_2026-12-10"]);
  });
  it("says what will happen, how much, and by when to act", () => {
    const t = reminderText(facts(), "2026-12-19");
    expect(t.title).toBe("Atlas CRM renews in 43 days");
    expect(t.body).toBe("USD 1,200.00 expected on 31 Jan 2027 from Northwind. Last day to cancel: 1 Jan 2027 (13 days left).");
    expect(reminderText(facts(), "2027-01-02").body).toMatch(/The last day to cancel was 1 Jan 2027\.$/);
    expect(reminderText(facts({ trial: true }), "2027-01-30").title).toBe("Atlas CRM: trial ends and billing starts tomorrow");
  });
});

import { formatDate } from "./dates";
import { type Decimal, formatMoney, sumMoney, toDecimal } from "./money";

/**
 * Why a service costs more or less than the month before (FINANCIAL_RULES 13).
 * The point is to separate what really changed from what only moved: a yearly bill that was paid last
 * month is no saving this month, and neither is a bill that's still to come or hasn't been entered yet.
 */
export type CompareEntry = { amount: Decimal; base: Decimal | null; currency: string; kind: string; /** One per bill, however many payments it took. */ bill: string };
export type ServiceInfo = {
  /** Months between bills; 0 for daily and weekly; null for purchases without a schedule. */
  everyMonths: number | null;
  state: "active" | "paused" | "ended" | null;
  startedOn: string | null;
  /** A billing date in the month that passed without an invoice. */
  missedOn: string | null;
  /** Domains and hosting: only their next renewal is known, not what was paid before. */
  asset: boolean;
};
export type Service = {
  key: string; label: string; vendor: string | null; href: string | null; info: ServiceInfo;
  before: CompareEntry[]; paid: CompareEntry[]; expected: CompareEntry[];
  /** Paid at some point in the year before these two months. */
  seen: boolean;
};
export type Direction = "up" | "down" | "timing" | "same";
export type Change = {
  key: string; label: string; vendor: string | null; href: string | null; direction: Direction; reason: string;
  before: string; paid: string; expected: string; now: string; delta: string; percent: string | null;
  /** What the change adds up to over 12 months, for monthly subscriptions whose price, start or end changed. */
  perYear: string | null;
};
export type Months = { month: string; previous: string; /** The month is still running. */ running: boolean; currency: string };

const name = (m: string) => formatDate(m, { month: "long" });
const total = (es: CompareEntry[]) => sumMoney(es.map((e) => e.base));
const bills = (es: CompareEntry[]) => new Set(es.filter((e) => e.amount.gt(0)).map((e) => e.bill)).size;
const every = (n: number) => (n === 12 ? "every year" : n % 12 === 0 ? `every ${n / 12} years` : `every ${n} months`);
const plural = (n: number) => (n === 1 ? "1 bill" : `${n} bills`);

/** Same single foreign currency and the same amount in it: only the exchange rate moved. */
function onlyRateMoved(a: CompareEntry[], b: CompareEntry[], base: string): string | null {
  const currencies = new Set([...a, ...b].map((e) => e.currency));
  const [c] = currencies;
  return currencies.size === 1 && c !== base && sumMoney(a.map((e) => e.amount)).eq(sumMoney(b.map((e) => e.amount))) ? c! : null;
}

function explain(s: Service, m: Months, before: Decimal, now: Decimal): { direction: Direction; reason: string; ongoing?: boolean } {
  const all = [...s.paid, ...s.expected], { info } = s, up = now.gt(before);
  const side = up ? "up" as const : "down" as const;
  if ([...s.before, ...all].some((e) => !e.base)) return { direction: "timing", reason: "Part of it has no exchange rate yet" };
  if (now.eq(before)) return { direction: "same", reason: "" };
  if (info.asset) return { direction: "timing", reason: info.everyMonths && info.everyMonths > 1 ? `Renews ${every(info.everyMonths)}` : "Renews this month" };

  const refund = sumMoney(s.paid.filter((e) => e.kind === "refund").map((e) => e.base)).abs();
  if (!up && refund.gt(0)) return { direction: "down", reason: `Refund of ${formatMoney(refund, m.currency)}` };
  if (s.before.some((e) => e.kind === "refund") && up) return { direction: "timing", reason: `${name(m.previous)} had a refund` };

  const long = (info.everyMonths ?? 0) > 1, started = !s.seen && !(info.startedOn && info.startedOn < m.previous);
  if (before.isZero()) {
    if (long && !started) return { direction: "timing", reason: `Billed ${every(info.everyMonths!)}` };
    if (started) return { direction: "up", reason: "New this month", ongoing: true };
    return info.everyMonths === null ? { direction: "up", reason: `Nothing was paid in ${name(m.previous)}` } : { direction: "timing", reason: `No payment in ${name(m.previous)}` };
  }
  if (now.isZero()) {
    if (long) return { direction: "timing", reason: `Billed ${every(info.everyMonths!)}` };
    if (info.state === "ended") return { direction: "down", reason: "Cancelled", ongoing: true };
    if (info.state === "paused") return { direction: "down", reason: "Paused" };
    if (info.missedOn) return { direction: "timing", reason: `Due ${formatDate(info.missedOn, { day: "numeric", month: "short" })}, no invoice added yet` };
    if (info.everyMonths !== null) return { direction: "timing", reason: `No bill in ${name(m.month)}` };
    return m.running ? { direction: "timing", reason: "Nothing paid yet this month" } : { direction: "down", reason: `Nothing was paid in ${name(m.month)}` };
  }
  const a = bills(s.before), b = bills(all);
  if (a !== b) {
    if (!up && info.missedOn) return { direction: "timing", reason: `Due ${formatDate(info.missedOn, { day: "numeric", month: "short" })}, no invoice added yet` };
    // On a schedule, more or fewer bills means a date fell on the other side of the month, not a new price.
    return { direction: info.everyMonths === null ? side : "timing", reason: `${plural(b)}, ${a} in ${name(m.previous)}` };
  }
  const currency = onlyRateMoved(s.before, all, m.currency);
  if (currency) return { direction: side, reason: `The ${currency} exchange rate moved` };
  return { direction: side, reason: info.everyMonths === null ? (up ? "Spent more" : "Spent less") : up ? "Price or usage went up" : "Price or usage went down", ongoing: true };
}

export function compareService(s: Service, m: Months): Change {
  const before = total(s.before), paid = total(s.paid), expected = total(s.expected), now = paid.plus(expected), delta = now.minus(before);
  const { direction, reason, ongoing } = explain(s, m, before, now);
  return {
    key: s.key, label: s.label, vendor: s.vendor, href: s.href, direction, reason, before: before.toString(), paid: paid.toString(), expected: expected.toString(), now: now.toString(), delta: delta.toString(),
    percent: before.gt(0) && !now.isZero() && !delta.isZero() ? delta.div(before).mul(100).toFixed(0) : null,
    perYear: ongoing && s.info.everyMonths === 1 ? delta.mul(12).toString() : null,
  };
}

export type Comparison = { changes: Record<Direction, Change[]>; before: string; paid: string; expected: string; now: string; up: string; down: string; timing: string };

/** All services together. `before + up + down + timing` is always exactly `now`. */
export function compareMonths(services: Service[], m: Months): Comparison {
  const all = services.map((s) => compareService(s, m)).sort((a, b) => toDecimal(b.delta).abs().comparedTo(toDecimal(a.delta).abs()) || a.label.localeCompare(b.label));
  const changes = { up: [], down: [], timing: [], same: [] } as Record<Direction, Change[]>;
  for (const c of all) changes[c.direction].push(c);
  const add = (cs: Change[], k: "before" | "paid" | "expected" | "now" | "delta") => sumMoney(cs.map((c) => c[k])).toString();
  return { changes, before: add(all, "before"), paid: add(all, "paid"), expected: add(all, "expected"), now: add(all, "now"), up: add(changes.up, "delta"), down: add(changes.down, "delta"), timing: add(changes.timing, "delta") };
}

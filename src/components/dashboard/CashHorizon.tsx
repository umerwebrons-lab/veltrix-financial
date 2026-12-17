import { addDaysIso, daysBetween, formatDate } from "@/lib/dates";
import { toDecimal, formatMoney } from "@/lib/money";

type Point = { day: string; amount: string | null };

/**
 * 91-day strip: verified payments (solid emerald) left of today, forecast renewals
 * (hatched blue outline) right of today. Forecast bars are never solid, so projected
 * spend can't be mistaken for money that has actually moved.
 */
export function CashHorizon({ from, today, to, paid, forecast, currency }: {
  from: string; today: string; to: string; paid: Point[]; forecast: Point[]; currency: string;
}) {
  const days = daysBetween(from, to) + 1;
  const todayIdx = daysBetween(from, today);
  const byDay = new Map<string, { paid?: string; forecast?: string }>();
  for (const p of paid) byDay.set(p.day, { ...byDay.get(p.day), paid: p.amount ?? "0" });
  for (const f of forecast) byDay.set(f.day, { ...byDay.get(f.day), forecast: f.amount ?? "0" });

  const amounts = [...paid, ...forecast].map((p) => toDecimal(p.amount));
  const max = amounts.reduce((m, a) => (a.gt(m) ? a : m), toDecimal(0));
  const paidTotal = paid.reduce((s, p) => s.plus(toDecimal(p.amount)), toDecimal(0));
  const fcTotal = forecast.reduce((s, p) => s.plus(toDecimal(p.amount)), toDecimal(0));
  const empty = max.isZero();

  const H = 120, barW = 100 / days;
  const label = `Last 45 days: ${formatMoney(paidTotal, currency)} paid. Next 45 days: ${formatMoney(fcTotal, currency)} expected from scheduled renewals.`;

  return (
    <figure className="m-0">
      <div className="relative" style={{ height: H }} role="img" aria-label={label}>
        <div className="absolute inset-y-0 rounded-l-[6px] bg-success-soft/50" style={{ left: 0, width: `${todayIdx * barW}%` }} />
        {empty ? (
          <p className="absolute inset-0 z-10 grid place-items-center"><span className="rounded-[var(--radius-control)] bg-surface px-3 py-1.5 text-[13px] text-muted">No verified payments or scheduled renewals in this window yet.</span></p>
        ) : (
          Array.from({ length: days }, (_, i) => {
            const day = addDaysIso(from, i);
            const v = byDay.get(day);
            const value = v?.paid ?? v?.forecast;
            if (!value) return null;
            const h = Math.max(3, toDecimal(value).div(max).mul(H - 14).toNumber());
            const isPaid = Boolean(v?.paid);
            return (
              <div key={day} title={`${formatDate(day)} · ${formatMoney(value, currency)} ${isPaid ? "paid" : "expected"}`}
                className={`absolute bottom-0 rounded-t-[2px] ${isPaid ? "bg-success" : "hatch-forecast"}`}
                style={{ left: `calc(${i * barW}% + 1px)`, width: `max(2px, calc(${barW}% - 2px))`, height: h }} />
            );
          })
        )}
        <div className="absolute inset-y-0 w-px bg-ink" style={{ left: `${(todayIdx + 0.5) * barW}%` }}>
          <span className="absolute -top-0.5 left-1.5 text-[11.5px] font-semibold text-ink">Today</span>
        </div>
        <div className="absolute inset-x-0 bottom-0 h-px bg-line" />
      </div>
      <figcaption className="mt-2 flex justify-between text-[12px] text-muted">
        <span>{formatDate(from, { day: "numeric", month: "short" })}</span>
        <span>{formatDate(to, { day: "numeric", month: "short" })}</span>
      </figcaption>
    </figure>
  );
}

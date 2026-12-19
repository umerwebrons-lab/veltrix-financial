# Renewal engine

A renewal is a **forecast**: a date a subscription is expected to bill, and a price. It never becomes an invoice or a payment by itself. Veltrix records decisions; it doesn't contact vendors.

Code: `src/server/renewals/` (rules), `src/server/domain/renewals.ts` (decisions), `src/server/approvals.ts`, `src/server/jobs/` (what runs), `src/workers/` (when it runs).

## Billing dates (`recurrence.ts`, `plan.ts`)
- A term sets the interval (day/week/month/year × count), first billing date (anchor), billing timezone and notice period.
- Date *n* = anchor + n × interval, always computed **from the anchor**, so it never drifts. Months and years clamp to the last day (31 Jan → 28/29 Feb → 31 Mar).
- Last day to cancel = billing date − notice days. Covered period = billing date to the day before the next one.
- Expected amount = the price in effect on that date. If no price is known for a date, no amount is made up and no renewal is planned.

| Subscription | Billing dates |
|---|---|
| Trial | from the trial end, or from the first billing date if that's later |
| Paused | none until the resume date; none at all without one |
| Cancelled | only up to the last day of service |
| Expired, archived | none |

## Keeping the schedule (`sync.ts`)
`syncRenewals` runs in the same transaction as every change to a subscription, and daily. It keeps 400 days ahead and is safe to repeat (unique `(subscription_id, scheduled_date)`).
- New terms or prices replace undecided forecasts. Renewals with a decision or an invoice stay on record.
- **New price for the first billing date**: a price that hasn't started can be replaced from its own first day. The old row is closed with an empty range (`effective_to` < `effective_from`), so it stays in the history and no date can match it.

## Decisions
Who: owner, finance admin, approver, department manager.

| Decision | Effect |
|---|---|
| Renew | confirmed at the expected price |
| Renew at a new price | confirmed, and the price changes from that billing date on |
| Remind me later | stays open; a reminder goes out on that day |
| Don't renew | the subscription ends the day before the billing date. The page says to cancel with the vendor, and by when |

A confirmed renewal can still be changed to "don't renew" until its billing date.

**Approval.** With renewal mode "needs approval", a request opens when the cancellation deadline is as close as the first reminder (30 days for a yearly plan, 7 for a monthly one). Approving or declining it is the same as deciding on the renewal page. Veltrix can't stop the vendor from billing if nobody decides.

## Invoices settle renewals
Approving an invoice links it to the nearest open billing date of its subscription:
- by the printed period start, within 3 days; otherwise by invoice date, within 10 days (less for short cycles);
- mid-cycle invoices (added seats, proration) match nothing and stay unlinked;
- voiding the invoice undoes the link and puts back the earlier decision.

## Reminders (`reminders.ts`)
- 30, 7 and 1 days before the last day to cancel. A lead time as long as the billing cycle is dropped, so monthly plans get 7 and 1, weekly plans get 1.
- A second set about the billing date itself is sent only when the notice period is 0, or at least 7 days. Otherwise both would say nearly the same thing.
- After downtime only the tightest reminder that applies is sent, not a backlog.
- Recipients: the subscription owner, the organization's owners and finance admins. Suspended members get nothing.
- Nothing is sent about decided, invoiced, paused or cancelled renewals.
- The ledger row (`renewal_reminders`, unique per occurrence, kind and person) and the notification commit together, so a reminder can't be sent twice or lost.

## Domains, hosting and budgets
The same daily run also sends:
- **Domains and hosting** (`web-assets.ts`): 30 and 7 days before the date; without auto-renew 60, 30, 14, 7, 3 and 1; marked as not renewing while auto-renew is still on 30, 7 and 1. One question after the date if nobody marked it as renewed. Everything due on a day comes as one message.
- **Budgets** (`server/budget-alerts.ts`): "likely to go over" and "over", each once per period and limit, to the person responsible and the organization's owners and finance admins.

## Jobs

| Job | When | What |
|---|---|---|
| `veltrix.tick` | every 10 minutes, and at start | finds organizations whose daily run is due: after 07:00 in their own timezone, once per local day |
| `renewals.daily` | queued by the tick | resumes paused subscriptions, extends schedules, opens approvals, sends reminders |
| `notifications.email` | every minute | sends queued e-mail (5 tries). Without `SMTP_URL`, marks it skipped, so turning e-mail on later doesn't send a backlog |
| `documents.retry` | hourly | reads documents that were waiting for the next day's free AI allowance |

- `npm run worker` runs them through pg-boss, which keeps its queue in the same Postgres.
- `npm run jobs:once` does one pass and exits, for a host that only has cron. `-- --any-hour` ignores the 07:00 rule.
- Each daily run is a `job_runs` row keyed `<organization>:<date>`. It's tried at most 5 times; the last failure notifies the organization's owners. One subscription failing doesn't hold up the others.

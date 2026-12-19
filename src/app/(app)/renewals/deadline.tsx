import { daysBetween, formatDate } from "@/lib/dates";

/** "6 days left to cancel", toned by urgency. One wording everywhere a deadline is shown. */
export function deadlineLabel(today: string, deadline: string): { text: string; tone: string } {
  const left = daysBetween(today, deadline);
  if (left < 0) return { text: "Too late to cancel", tone: "text-faint" };
  if (left === 0) return { text: "Last day to cancel", tone: "font-medium text-danger-ink" };
  return { text: `${left} ${left === 1 ? "day" : "days"} left to cancel`, tone: left <= 7 ? "font-medium text-warning-ink" : "text-muted" };
}

export function Deadline({ today, date, decided }: { today: string; date: string; decided?: boolean }) {
  const l = deadlineLabel(today, date);
  return (
    <>
      <p>{formatDate(date)}</p>
      {!decided && <p className={`text-[12.5px] ${l.tone}`}>{l.text}</p>}
    </>
  );
}

import { BellRing, CalendarClock, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/ui/primitives";
import { AuthScene } from "./AuthScene";

const POINTS = [
  { icon: CalendarClock, title: "Every renewal on one calendar", body: "Subscriptions, domains and hosting, with reminders before the notice date." },
  { icon: BellRing, title: "Paid and expected, never mixed up", body: "Solid bars are money that left; hatched ones are still to come." },
  { icon: ShieldCheck, title: "Who approved what, and when", body: "Two-step sign-in and an audit log nobody can edit." },
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="auth-grid flex min-h-dvh flex-col">
        <header className="px-8 py-6"><Logo /></header>
        <main className="flex flex-1 items-start justify-center px-4 pt-[6vh] pb-16"><div className="enter w-full max-w-[400px]">{children}</div></main>
        <footer className="flex flex-wrap items-center justify-between gap-2 px-8 py-6 text-[12.5px] text-muted">
          <span>Access is by invitation only. Ask your finance administrator for an invite.</span>
          <span className="inline-flex items-center gap-1.5"><ShieldCheck size={14} aria-hidden className="text-success" />Encrypted connection</span>
        </footer>
      </div>
      <aside className="auth-dots hidden flex-col justify-center gap-8 overflow-hidden border-l border-line bg-primary-soft px-14 lg:flex">
        <AuthScene />
        <div className="max-w-md">
          <p className="font-display text-[26px] leading-snug font-extrabold tracking-[-0.02em] text-balance">Know what renews next, what it costs, and who signed it off.</p>
          <ul className="mt-7 flex flex-col gap-4">
            {POINTS.map(({ icon: Icon, title, body }, i) => (
              <li key={title} className="enter flex gap-3.5" style={{ animationDelay: `${300 + i * 120}ms` }}>
                <span className="grid size-9 shrink-0 place-items-center rounded-[8px] border border-[#C7D2FE] bg-white text-primary shadow-[var(--shadow-panel)]"><Icon size={17} aria-hidden /></span>
                <span><span className="block text-[14px] font-semibold">{title}</span><span className="block text-[13px] text-muted">{body}</span></span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

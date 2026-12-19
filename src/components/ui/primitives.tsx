import { forwardRef } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

// ── Logo ─────────────────────────────────────────────────────────────────────
/** The mark: a solid arm (paid) and one in instalments (to come). Same drawing as public/brand/icon.svg. Decorative: always next to a name or inside a labelled link. */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={cn("shrink-0", className)} aria-hidden>
      <rect width="64" height="64" rx="14" className="fill-primary" />
      <path fill="#fff" d="M9 14H22L32 38H45L40 50H24Z" />
      <path fill="#fff" d="M37 26H50L46.67 34H33.67Z" />
      <path fill="#6EE7B7" d="M42 14H55L51.67 22H38.67Z" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span role="img" className={cn("font-display text-[22px] font-extrabold tracking-[-0.04em] text-ink", className)} aria-label="Veltrix">
      veltrix<span className="text-primary">.</span>
    </span>
  );
}

/** Mark and wordmark side by side. */
export function Logo({ className }: { className?: string }) {
  return <span className={cn("inline-flex items-center gap-2.5", className)}><LogoMark size={34} /><Wordmark className="text-[24px] leading-none" /></span>;
}

// ── Button ───────────────────────────────────────────────────────────────────
type Variant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-primary text-white hover:bg-primary-hover hover:shadow-[var(--shadow-lift)]",
  secondary: "bg-surface text-ink border border-line hover:bg-wash",
  ghost: "text-ink-2 hover:bg-wash",
  danger: "bg-danger text-white hover:bg-danger-ink",
};
const base =
  "inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] px-3.5 h-9 text-[13.5px] font-medium transition-[color,background-color,box-shadow,transform] duration-150 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap";

export const Button = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }>(
  ({ variant = "primary", className, ...props }, ref) => (
    <button ref={ref} className={cn(base, variants[variant], className)} {...props} />
  ),
);
Button.displayName = "Button";

export function ButtonLink({ href, variant = "primary", className, children }: { href: string; variant?: Variant; className?: string; children: React.ReactNode }) {
  return <Link href={href} className={cn(base, variants[variant], className)}>{children}</Link>;
}

// ── Form controls ────────────────────────────────────────────────────────────
const control =
  "w-full h-9 rounded-[var(--radius-control)] border border-line bg-surface px-3 text-[13.5px] text-ink placeholder:text-faint transition-colors hover:border-faint focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary/15 aria-[invalid=true]:border-danger";

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(control, className)} {...p} />
));
Input.displayName = "Input";

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, ref) => (
  <select ref={ref} className={cn(control, "pr-8", className)} {...p} />
));
Select.displayName = "Select";

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(control, "h-auto min-h-20 py-2", className)} {...p} />
));
Textarea.displayName = "Textarea";

export function Field({ label, htmlFor, hint, warning, error, children, className }: {
  label: string; htmlFor: string; hint?: string; warning?: string; error?: string; children: React.ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-ink-2">{label}</label>
      {children}
      {error ? <p className="text-[12.5px] text-danger-ink" role="alert">{error}</p>
        : warning ? <p id={`${htmlFor}-warning`} className="text-[12.5px] text-warning-ink">{warning}</p>
        : hint ? <p className="text-[12.5px] text-muted">{hint}</p> : null}
    </div>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return <div role="alert" className="rounded-[var(--radius-control)] border border-danger/25 bg-danger-soft px-3 py-2 text-[13px] text-danger-ink">{message}</div>;
}

// ── Layout ───────────────────────────────────────────────────────────────────
export function Panel({ className, children, ...p }: React.HTMLAttributes<HTMLElement>) {
  return <section className={cn("rounded-[var(--radius-panel)] border border-line bg-surface shadow-[var(--shadow-panel)]", className)} {...p}>{children}</section>;
}

export function PanelHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <header className="flex items-start justify-between gap-4 border-b border-line-soft px-5 py-3.5">
      <div>
        <h2 className="text-[15px] font-bold">{title}</h2>
        {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl">
        <h1 className="text-[26px] font-extrabold leading-tight">{title}</h1>
        {description && <p className="mt-1 text-[14px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <p className="font-display text-[15px] font-bold">{title}</p>
      <p className="mt-1 max-w-sm text-[13.5px] text-muted">{body}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Technical identifiers (invoice numbers, references) — the only place mono is used. */
export function Mono({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("font-mono text-[12.5px] text-ink-2", className)}>{children}</span>;
}

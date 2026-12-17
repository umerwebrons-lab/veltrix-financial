export function AuthCard({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[var(--radius-panel)] border border-line bg-surface p-7">
      <h1 className="text-[22px] font-extrabold">{title}</h1>
      {description && <p className="mt-1.5 text-[13.5px] text-muted">{description}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

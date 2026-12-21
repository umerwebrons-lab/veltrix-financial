export function AuthCard({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="relative overflow-hidden rounded-[14px] border border-line bg-surface p-7 shadow-[0_1px_2px_rgb(15_23_42/0.04),0_24px_48px_-28px_rgb(79_70_229/0.35)] sm:p-8">
      <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-primary" />
      <h1 className="text-[22px] font-extrabold">{title}</h1>
      {description && <p className="mt-1.5 text-[13.5px] text-muted">{description}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

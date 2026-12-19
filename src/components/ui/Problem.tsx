import { LogoMark } from "./primitives";

/** Full-page message when there's nothing to show: missing page, or something broke. */
export function Problem({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-[14vh] text-center">
      <LogoMark size={52} />
      <h1 className="mt-6 text-[24px] font-extrabold">{title}</h1>
      <p className="mt-2 text-[14px] text-muted text-balance">{body}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">{children}</div>
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { requirePageSession } from "@/lib/auth/guard";
import { AUDIT_AREAS, auditChanges, auditHref, auditLabel } from "@/lib/audit-labels";
import { listAuditEvents, listAuditPeople } from "@/server/queries/audit";
import { Button, EmptyState, Input, Mono, PageHeader, Panel, Select } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Audit log" };
type Params = { area?: string; who?: string; from?: string; to?: string; page?: string };

export default async function AuditPage({ searchParams }: { searchParams: Promise<Params> }) {
  const s = await requirePageSession("audit:read");
  const sp = await searchParams;
  const [{ rows, page, more }, people] = await Promise.all([listAuditEvents(s.organizationId, s.timezone, { ...sp, page: Number(sp.page) || 1 }), listAuditPeople(s.organizationId)]);
  const filtered = !!(sp.area || sp.who || sp.from || sp.to);
  const when = new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const to = (n: number) => `/audit?${new URLSearchParams([...Object.entries({ area: sp.area, who: sp.who, from: sp.from, to: sp.to }).filter((e): e is [string, string] => !!e[1]), ["page", String(n)]])}`;
  const link = "text-[13.5px] font-medium text-primary hover:underline";

  return (
    <>
      <PageHeader title="Audit log" description="Who changed what, and when. Entries can't be edited or deleted." />
      <Panel>
        <form action="/audit" className="flex flex-wrap items-center gap-2 border-b border-line-soft px-5 py-3 text-[13px] text-muted">
          <Select name="area" aria-label="Area" defaultValue={sp.area ?? ""} className="w-full sm:w-64"><option value="">All areas</option>{Object.entries(AUDIT_AREAS).map(([k, a]) => <option key={k} value={k}>{a.label}</option>)}</Select>
          <Select name="who" aria-label="Person" defaultValue={sp.who ?? ""} className="w-full sm:w-48"><option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="system">Automatic</option></Select>
          <label className="flex items-center gap-2">From <Input type="date" name="from" defaultValue={sp.from} className="w-36" /></label>
          <label className="flex items-center gap-2">to <Input type="date" name="to" defaultValue={sp.to} className="w-36" /></label>
          <Button type="submit" variant="secondary">Show</Button>
          {filtered && <Link href="/audit" className={link}>Clear</Link>}
        </form>
        {rows.length === 0 ? <EmptyState title={filtered || page > 1 ? "Nothing matches" : "Nothing recorded yet"} body={filtered || page > 1 ? "Try a wider period or another area." : "Every change from now on appears here."} /> : (
          <ul className="divide-y divide-line-soft">
            {rows.map((e) => {
              const changes = auditChanges(e.before, e.after), href = auditHref(e.type, e.resourceId);
              return (
                <li key={e.id} className="grid gap-x-6 gap-y-1 px-5 py-3 text-[13.5px] md:grid-cols-[11rem_minmax(0,1fr)_12rem]">
                  <time dateTime={e.at.toISOString()} className="num text-muted">{when.format(e.at)}</time>
                  <div className="min-w-0">
                    <p className="font-medium">{auditLabel(e.action)}{href && <Link href={href} className={`${link} ml-2`}>Open</Link>}</p>
                    {changes.length > 0 && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-[12.5px] text-muted">{changes.length === 1 ? "1 detail" : `${changes.length} details`}</summary>
                        <dl className="mt-2 grid gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-[9rem_minmax(0,1fr)]">
                          {changes.map((c) => (
                            <div key={c.field} className="contents">
                              <dt className="text-muted">{c.field}</dt>
                              <dd className="min-w-0 [overflow-wrap:anywhere]">{c.before !== null && c.after !== null ? <><del className="text-muted">{c.before}</del> <ins className="no-underline">{c.after}</ins></> : c.after ?? <del className="text-muted">{c.before}</del>}</dd>
                            </div>
                          ))}
                        </dl>
                      </details>
                    )}
                  </div>
                  <p className="min-w-0 text-ink-2 [overflow-wrap:anywhere] md:text-right">{e.name ?? (e.email === "system" || !e.email ? "Automatic" : e.email)}{e.ip && <span className="block text-[12px] text-muted"><Mono>{e.ip}</Mono></span>}</p>
                </li>
              );
            })}
          </ul>
        )}
        {(page > 1 || more) && <nav aria-label="Pages" className="flex items-center justify-between border-t border-line-soft px-5 py-3">{page > 1 ? <Link href={to(page - 1)} className={link}>Newer</Link> : <span />}{more && <Link href={to(page + 1)} className={link}>Older</Link>}</nav>}
      </Panel>
    </>
  );
}

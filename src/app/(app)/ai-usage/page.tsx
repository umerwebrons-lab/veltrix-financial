import type { Metadata } from "next";
import Link from "next/link";
import { requirePageSession, can } from "@/lib/auth/guard";
import { getAiUsage } from "@/server/queries/ai-usage";
import { updateAiSettingsAction } from "@/server/actions/documents";
import { MAX_DAILY_NEURONS } from "@/server/domain/ai-settings";
import { Panel, PanelHeader, PageHeader, EmptyState, Field, Input, Mono } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { Badge } from "@/components/ui/status";
import { ActionForm } from "@/components/forms/ActionForm";

export const metadata: Metadata = { title: "AI usage" };

const STAGES: [string, string][] = [["text", "PDF text, no AI"], ["ocr", "Local OCR, no AI"], ["ai_light", "Light AI model"], ["ai_advanced", "Stronger AI model"]];
const EVENT: Record<string, [string, "paid" | "danger" | "warning" | "neutral"]> = {
  success: ["Done", "paid"], failed: ["Failed", "danger"], timeout: ["Timed out", "danger"], invalid_output: ["Output discarded", "warning"],
  skipped_budget: ["Stopped by limit", "warning"], in_progress: ["Running", "neutral"],
};
const PROVIDERS: Record<string, string> = { cloudflare: "Cloudflare Workers AI (free allocation)", ollama: "Ollama on your own server" };
const n = (x: number) => x.toLocaleString("en-US");

export default async function AiUsagePage() {
  const s = await requirePageSession("ai:read");
  const u = await getAiUsage(s.organizationId);
  const docs = u.stages.reduce((t, x) => t + x.n, 0);
  const limit = u.settings.dailyNeuronLimit;
  const pct = limit > 0 ? Math.min(100, (u.today / limit) * 100) : 0;
  const kept = u.accuracy.confirmed - u.accuracy.corrected;

  return (
    <>
      <PageHeader title="AI usage" description="Most invoices are read on this server without AI. AI only helps when something is missing or unclear, and only within a free daily allowance." />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel>
            <PanelHeader title="How documents were read" description="Last 30 days, by the last step each reading needed." />
            {docs === 0 ? <EmptyState title="No documents read yet" body="Upload an invoice in Documents to see how it was read." /> : (
              <ul className="flex flex-col gap-3 px-5 py-4">
                {STAGES.map(([key, label]) => {
                  const count = u.stages.find((x) => x.stage === key)?.n ?? 0;
                  return (
                    <li key={key} className="grid grid-cols-[9.5rem_1fr_auto] items-center gap-3 text-[13.5px]">
                      <span className="text-ink-2">{label}</span>
                      <span aria-hidden className="h-2 overflow-hidden rounded-full bg-wash">
                        <span className={`block h-full rounded-full ${key.startsWith("ai") ? "bg-secondary" : "bg-success"}`} style={{ width: `${(count / docs) * 100}%` }} />
                      </span>
                      <span className="num w-10 text-right font-medium">{n(count)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            {u.accuracy.confirmed > 0 && (
              <p className="border-t border-line-soft px-5 py-3 text-[13px] text-muted">
                On confirmed documents, {n(kept)} of {n(u.accuracy.confirmed)} values read ({Math.round((kept / u.accuracy.confirmed) * 100)}%) didn&apos;t need correcting.
              </p>
            )}
          </Panel>

          <Panel>
            <PanelHeader title="Recent AI calls" description="Every call is recorded, including ones stopped by the limit." />
            {u.events.length === 0 ? (
              <EmptyState title="No AI calls" body={u.provider ? "Nothing has needed AI so far." : "AI isn't connected, so a person completes anything unclear."} />
            ) : (
              <Table>
                <thead><tr><Th>When</Th><Th>Document</Th><Th>Model</Th><Th>Result</Th><Th align="right">Neurons</Th></tr></thead>
                <tbody>{u.events.map((e) => {
                  const [label, tone] = EVENT[e.status] ?? [e.status, "neutral" as const];
                  return (
                    <Tr key={e.id}>
                      <Td className="whitespace-nowrap text-ink-2">{e.createdAt.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: s.timezone })}</Td>
                      <Td>{e.documentId ? <Link href={`/documents/${e.documentId}`} className="block max-w-[14rem] truncate hover:text-primary">{e.filename}</Link> : <span className="text-faint">—</span>}</Td>
                      <Td><Mono>{e.model.split("/").pop()}</Mono></Td>
                      <Td><Badge tone={tone}>{label}</Badge>{e.failureReason && <p className="mt-1 max-w-xs text-[12.5px] text-muted">{e.failureReason}</p>}</Td>
                      <Td align="right"><span className="num">{n(e.neurons)}</span></Td>
                    </Tr>
                  );
                })}</tbody>
              </Table>
            )}
          </Panel>
        </div>

        <aside className="flex flex-col gap-6">
          <Panel className="p-5">
            <p className="text-[13px] text-muted">Used today</p>
            <p className="mt-1 font-display text-[28px] font-extrabold tracking-[-0.03em]">{n(u.today)} <span className="text-[14px] font-medium tracking-normal text-muted">of {n(limit)} neurons</span></p>
            <div role="meter" aria-label="Neurons used today" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={u.today} className="mt-3 h-2 overflow-hidden rounded-full bg-wash">
              <div className={`h-full rounded-full ${pct >= 80 ? "bg-warning-ink" : "bg-primary"}`} style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-3 text-[13px] text-muted">Neurons are Cloudflare&apos;s usage unit. The count resets at 00:00 UTC, and reading stops before the free allowance runs out.</p>
            <dl className="mt-4 border-t border-line-soft pt-4 text-[13px]">
              <dt className="text-muted">Provider</dt>
              <dd className="mt-0.5 font-medium">{u.provider ? PROVIDERS[u.provider] ?? u.provider : "Not connected"}</dd>
              {!u.provider && <dd className="mt-1 text-muted">Reading still works without it. A free provider can be connected in the server&apos;s environment settings.</dd>}
            </dl>
          </Panel>

          <Panel className="p-5">
            <h2 className="text-[15px] font-bold">AI settings</h2>
            {can(s, "ai:manage") ? (
              <ActionForm action={updateAiSettingsAction} submitLabel="Save AI settings" className="mt-4">
                <label className="flex items-start gap-2.5 text-[13.5px]">
                  <input type="checkbox" name="enabled" defaultChecked={u.settings.enabled} className="mt-0.5 size-4 accent-primary" />
                  <span>Use AI when a document is unclear<span className="block text-[12.5px] text-muted">The document&apos;s text is sent to the provider above.</span></span>
                </label>
                <label className="flex items-start gap-2.5 text-[13.5px]">
                  <input type="checkbox" name="allowAdvancedEscalation" defaultChecked={u.settings.allowAdvancedEscalation} className="mt-0.5 size-4 accent-primary" />
                  <span>Allow the stronger model<span className="block text-[12.5px] text-muted">Uses about six times more of the allowance per document.</span></span>
                </label>
                <Field label="Daily limit (neurons)" htmlFor="dailyNeuronLimit" hint={`Up to ${n(MAX_DAILY_NEURONS)}, the size of Cloudflare's free allowance.`}>
                  <Input id="dailyNeuronLimit" name="dailyNeuronLimit" type="number" min={0} max={MAX_DAILY_NEURONS} step={1} required defaultValue={limit} className="num" />
                </Field>
              </ActionForm>
            ) : <p className="mt-2 text-[13.5px] text-muted">AI is {u.settings.enabled ? "on" : "off"}. Only a super admin can change this.</p>}
          </Panel>
        </aside>
      </div>
    </>
  );
}

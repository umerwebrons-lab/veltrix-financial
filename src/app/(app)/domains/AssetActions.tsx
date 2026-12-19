import Link from "next/link";
import { Pencil, RotateCw, Trash2 } from "lucide-react";
import { DialogAction } from "@/components/forms/DialogAction";
import { Field, Input } from "@/components/ui/primitives";
import { formatDate } from "@/lib/dates";
import { addMonthsIso } from "@/lib/periods";
import { deleteWebAssetAction, renewWebAssetAction } from "@/server/actions/web-assets";
import type { WebAsset } from "@/server/queries/web-assets";
import { plainAmount } from "./AssetFields";

export function RenewAsset({ a, compact, idPrefix = "renew" }: { a: WebAsset; compact?: boolean; /** Unique per place on the page: the list renders each row for phones and for desktops. */ idPrefix?: string }) {
  return (
    <DialogAction action={renewWebAssetAction.bind(null, a.id, a.expiresOn)} confirmLabel="Mark as renewed" title={`Mark ${a.name} as renewed`}
      body={`Use this after it has been renewed at ${a.provider}. To record what you paid, upload the invoice in Documents.`}
      trigger={compact ? <RotateCw size={16} /> : "Mark as renewed"} triggerLabel={compact ? `Mark ${a.name} as renewed` : undefined}
      triggerClassName={compact ? undefined : "h-9 border border-line bg-surface px-3.5 text-[13.5px] text-ink"}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="New expiration date" htmlFor={`${idPrefix}-date-${a.id}`} hint={`Was ${formatDate(a.expiresOn)}`}>
          <Input id={`${idPrefix}-date-${a.id}`} name="expiresOn" type="date" required defaultValue={addMonthsIso(a.expiresOn, a.termMonths)} />
        </Field>
        <Field label={`Next renewal cost (${a.currencyCode})`} htmlFor={`${idPrefix}-cost-${a.id}`}>
          <Input id={`${idPrefix}-cost-${a.id}`} name="renewalCost" required inputMode="decimal" className="num" defaultValue={plainAmount(a.renewalCost, a.currencyCode)} />
        </Field>
      </div>
    </DialogAction>
  );
}

export function DeleteAsset({ a, compact }: { a: WebAsset; compact?: boolean }) {
  return (
    <DialogAction action={deleteWebAssetAction.bind(null, a.id, !compact)} danger confirmLabel="Delete" pendingLabel="Deleting…" title={`Delete ${a.name}?`}
      body="It disappears from this list, its reminders stop, and its cost leaves the forecast. Nothing changes at the provider."
      trigger={compact ? <Trash2 size={16} /> : "Delete"} triggerLabel={compact ? `Delete ${a.name}` : undefined}
      triggerClassName={compact ? "hover:text-danger-ink" : "h-9 border border-line bg-surface px-3.5 text-[13.5px] text-danger-ink"} />
  );
}

export function RowActions({ a, idPrefix }: { a: WebAsset; idPrefix: string }) {
  return (
    <div className="flex justify-end gap-0.5">
      {a.status !== "cancelled" && <RenewAsset a={a} compact idPrefix={idPrefix} />}
      <Link href={`/domains/${a.id}`} aria-label={`Edit ${a.name}`} title={`Edit ${a.name}`} className="inline-grid size-8 place-items-center rounded-[var(--radius-control)] text-ink-2 hover:bg-wash"><Pencil size={16} /></Link>
      <DeleteAsset a={a} compact />
    </div>
  );
}

import type { Metadata } from "next";
import { Check, Minus } from "lucide-react";
import { requirePageSession } from "@/lib/auth/guard";
import { listTrustedDevices, recoveryCodesLeft } from "@/lib/auth/service";
import { NewPassword } from "@/components/auth/NewPassword";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { RecoveryCodes } from "./RecoveryCodes";
import { deviceToken } from "@/lib/auth/session";
import { formatDate } from "@/lib/dates";
import { ROLE_HELP } from "@/lib/format";
import { hasPermission, ROLE_LABELS, type Permission } from "@/lib/rbac";
import { changePasswordAction, forgetDeviceAction, renewRecoveryCodesAction } from "@/server/actions/account";
import { ActionForm, ConfirmAction } from "@/components/forms/ActionForm";
import { EmptyState, Field, Input, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { Badge } from "@/components/ui/status";

export const metadata: Metadata = { title: "Your account" };

const ACCESS: [string, Permission][] = [
  ["See payments, budgets and reports", "payment:read"], ["Update subscriptions, domains and hosting", "subscription:write"], ["Enter invoices", "invoice:write"], ["Record payments", "payment:write"],
  ["Approve invoices", "invoice:approve"], ["Verify payments", "payment:verify"], ["Decide renewals", "renewal:decide"], ["Set budgets and exchange rates", "budget:write"],
  ["Export reports", "report:export"], ["See the audit log", "audit:read"], ["Manage the team", "team:manage"], ["Change organization settings", "settings:write"],
];

/** "Chrome on Windows", good enough to recognize your own devices. */
function deviceName(ua: string | null): string {
  const u = ua ?? "";
  const first = (list: [RegExp, string][]) => list.find(([r]) => r.test(u))?.[1];
  const browser = first([[/Edg\//, "Edge"], [/OPR\//, "Opera"], [/Firefox\//, "Firefox"], [/Chrome\//, "Chrome"], [/Safari\//, "Safari"]]) ?? "Browser";
  const os = first([[/iPhone|iPad/, "iPhone or iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS/, "Mac"], [/Linux/, "Linux"]]);
  return os ? `${browser} on ${os}` : browser;
}

export default async function AccountPage() {
  const s = await requirePageSession();
  const [devices, left] = await Promise.all([listTrustedDevices(s.userId, await deviceToken()), recoveryCodesLeft(s.userId)]);
  const day = (d: Date) => formatDate(d.toISOString());
  return (
    <>
      <PageHeader title="Your account" description={`${s.name}, ${s.email}`} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <div className="grid gap-6">
        <Panel>
          <PanelHeader title="Remembered devices" description="These ask for your password but not for a verification code, until the date shown." />
          {devices.length === 0 ? <EmptyState title="No remembered devices" body="Tick “Remember this device for 30 days” when you enter your verification code." /> : (
            <>
              <ul className="divide-y divide-line-soft">
                {devices.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                    <div>
                      <p className="flex flex-wrap items-center gap-2 font-medium">{deviceName(d.userAgent)}{d.current && <Badge tone="paid">This device</Badge>}</p>
                      <p className="text-[12.5px] text-muted">Until {day(d.expiresAt)}, last used {day(d.lastUsedAt)}{d.ipAddress && ` from ${d.ipAddress}`}</p>
                    </div>
                    <ConfirmAction action={forgetDeviceAction.bind(null, d.id)} label="Remove" variant="ghost" danger title="Remove this device?" body="It asks for a verification code at the next sign-in." />
                  </li>
                ))}
              </ul>
              {devices.length > 1 && <div className="border-t border-line-soft px-5 py-3.5"><ConfirmAction action={forgetDeviceAction.bind(null, "all")} label="Remove all devices" danger title="Remove all devices?" body="Each one asks for a verification code at the next sign-in." /></div>}
            </>
          )}
        </Panel>
        <Panel>
          <PanelHeader title={`Access level: ${ROLE_LABELS[s.role]}`} description={ROLE_HELP[s.role]} />
          <ul className="grid gap-x-6 gap-y-2.5 p-5 text-[13.5px] sm:grid-cols-2">
            {ACCESS.map(([label, p]) => {
              const yes = hasPermission(s.role, p);
              return <li key={p} className={`flex items-start gap-2 ${yes ? "" : "text-muted"}`}>{yes ? <Check size={16} className="mt-0.5 shrink-0 text-success-ink" aria-hidden /> : <Minus size={16} className="mt-0.5 shrink-0" aria-hidden />}<span>{label}{!yes && <span className="sr-only"> (not included)</span>}</span></li>;
            })}
          </ul>
        </Panel>
        </div>
        <Panel>
          <PanelHeader title="Password" description="Changing it signs you out on every other device." />
          <ActionForm action={changePasswordAction} submitLabel="Change password" resetOnSuccess className="p-5">
            <input type="text" name="username" autoComplete="username" value={s.email} readOnly hidden />
            <Field label="Current password" htmlFor="current"><PasswordInput id="current" name="current" autoComplete="current-password" required maxLength={256} /></Field>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <Field label="New password" htmlFor="password"><NewPassword /></Field>
              <Field label="Confirm new password" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" required maxLength={256} /></Field>
            </div>
          </ActionForm>
        </Panel>
        {s.mfaEnabled && (
          <Panel>
            <PanelHeader title="Recovery codes" description={`${left} of 10 left. Each one lets you sign in once without your phone.${left <= 3 ? " Make new ones soon." : ""}`} />
            <RecoveryCodes action={renewRecoveryCodesAction} />
          </Panel>
        )}
      </div>
    </>
  );
}

import type { Metadata } from "next";
import { requirePageSession } from "@/lib/auth/guard";
import { listMembers, listOpenInvitations } from "@/server/domain/team";
import { inviteAction, revokeInviteAction, changeRoleAction, suspendAction, resetMfaAction } from "@/server/actions/admin";
import { assignableRoles, ROLE_LABELS, type UserRole } from "@/lib/rbac";
import { ROLE_HELP } from "@/lib/format";
import { formatDate } from "@/lib/dates";
import { getMailer } from "@/lib/mailer";
import { Panel, PanelHeader, PageHeader, Select } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { Badge } from "@/components/ui/status";
import { ActionForm, ConfirmAction } from "@/components/forms/ActionForm";
import { InviteForm } from "./InviteForm";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const s = await requirePageSession("team:manage");
  const [members, invites] = await Promise.all([listMembers(s.organizationId), listOpenInvitations(s.organizationId)]);
  const roles = assignableRoles(s.role);
  const roleOptions = roles.map((r) => ({ value: r, label: ROLE_LABELS[r], help: ROLE_HELP[r] ?? "" }));
  const manageable = (role: UserRole) => s.role === "owner" || role !== "owner";

  return (
    <>
      <PageHeader title="Team" description="Access is by invitation only. Everyone signs in with a password and an authenticator app." />
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Panel>
          <PanelHeader title="Members" />
          <Table>
            <thead><tr><Th>Person</Th><Th>Role</Th><Th>Two-step</Th><Th>Last sign-in</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
            <tbody>{members.map((m) => {
              const self = m.userId === s.userId;
              const editable = !self && manageable(m.role);
              return (
                <Tr key={m.membershipId} className={m.status === "suspended" ? "opacity-60" : undefined}>
                  <Td><p className="font-medium">{m.name || "—"}{self && <span className="ml-1.5 text-[12px] font-normal text-muted">(you)</span>}</p><p className="text-[12.5px] text-muted">{m.email}</p></Td>
                  <Td>
                    {editable ? (
                      <ActionForm action={changeRoleAction.bind(null, m.userId)} submitLabel="Change" variant="ghost" className="flex-row items-center gap-1" submitClassName="h-8 px-2">
                        <Select name="role" defaultValue={m.role} aria-label={`Role for ${m.email}`} className="h-8 w-44">
                          {roleOptions.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                        </Select>
                      </ActionForm>
                    ) : <span className="text-ink-2">{ROLE_LABELS[m.role]}</span>}
                  </Td>
                  <Td>{m.mfaEnabled ? <Badge tone="paid">On</Badge> : <Badge tone="warning">Not set up</Badge>}</Td>
                  <Td className="text-ink-2">{m.lastLoginAt ? formatDate(m.lastLoginAt.toISOString()) : "Never"}</Td>
                  <Td className="text-right">
                    <div className="flex flex-wrap justify-end gap-1">
                    {editable && m.mfaEnabled && <ConfirmAction action={resetMfaAction.bind(null, m.userId)} label="Reset two-step" variant="ghost" title={`Reset two-step verification for ${m.email}?`} body="Only if they lost both their phone and their recovery codes. They're signed out everywhere and set up a new authenticator at the next sign-in." />}
                    {editable && (m.status === "active"
                      ? <ConfirmAction action={suspendAction.bind(null, m.userId, true)} label="Suspend" variant="ghost" danger title={`Suspend ${m.email}?`} body="They're signed out everywhere and can't sign in until restored." />
                      : <ConfirmAction action={suspendAction.bind(null, m.userId, false)} label="Restore" variant="secondary" title={`Restore access for ${m.email}?`} />)}
                    </div>
                  </Td>
                </Tr>
              );
            })}</tbody>
          </Table>
        </Panel>

        <div className="flex flex-col gap-6">
          <Panel>
            <PanelHeader title="Invite someone" description={getMailer() ? "They get an e-mail with a link to join." : "No mail server is set up, so copy the link and send it yourself."} />
            <div className="p-5"><InviteForm action={inviteAction} roles={roleOptions} /></div>
          </Panel>
          <Panel>
            <PanelHeader title="Open invitations" />
            {invites.length === 0 ? <p className="px-5 py-4 text-[13px] text-muted">None.</p> : (
              <ul className="divide-y divide-line-soft">
                {invites.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                    <div><p className="text-[13.5px] font-medium">{i.email}</p><p className="text-[12.5px] text-muted">{ROLE_LABELS[i.role]} · expires {formatDate(i.expiresAt.toISOString())}</p></div>
                    <ConfirmAction action={revokeInviteAction.bind(null, i.id)} label="Revoke" variant="ghost" danger title="Revoke this invitation?" />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

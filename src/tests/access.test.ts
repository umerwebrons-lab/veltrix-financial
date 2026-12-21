import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hasPermission, PERMISSIONS, ROLES, type Permission, type UserRole } from "@/lib/rbac";

const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p.replace(/\\/g, "/")]; });
const files = walk("src").filter((f) => /\.tsx?$/.test(f) && !f.includes("/tests/"));
const read = (f: string) => readFileSync(f, "utf8");
/** Source of each exported async function in a file. */
const functions = (src: string) => src.split(/^(?=export (?:async function|const|default))/m).filter((x) => x.startsWith("export")).map((code) => ({ name: /(?:function|const)\s+(\w+)/.exec(code)?.[1] ?? "default", code }));

describe("every entry point checks who's asking", () => {
  // Reached before someone is signed in. They have their own checks and rate limits (see auth tests).
  const SIGN_IN = "src/app/(auth)/actions.ts";
  const actions = files.filter((f) => /^"use server"/.test(read(f)) && f !== SIGN_IN);

  it("finds the server actions", () => { expect(actions.length).toBeGreaterThanOrEqual(9); });
  it.each(actions)("%s", (f) => {
    // Only someone's own notifications, devices and password need no particular permission.
    const own = ["openNotificationAction", "markAllReadAction", "forgetDeviceAction", "changePasswordAction", "renewRecoveryCodesAction"];
    for (const { name, code } of functions(read(f))) {
      const check = /\b(?:actor|authorize)\((?:"([a-z]+:[a-z]+)")?\)/.exec(code);
      expect(check, `${name} has no permission check`).not.toBeNull();
      if (!own.includes(name)) expect(PERMISSIONS as readonly string[], name).toContain(check![1]);
    }
  });
  it("no inline server actions hide elsewhere", () => { expect(files.filter((f) => /^\s+["']use server["']/m.test(read(f)))).toEqual([]); });

  it.each(files.filter((f) => /^src\/app\/\(app\)\/.*page\.tsx$/.test(f)))("%s", (f) => {
    const m = /await requirePageSession\((?:"([a-z]+:[a-z]+)")?\)/.exec(read(f));
    expect(m).not.toBeNull();
    if (!f.endsWith("(app)/account/page.tsx") && !f.endsWith("(app)/notifications/page.tsx") && !f.endsWith("(app)/page.tsx")) expect(PERMISSIONS as readonly string[]).toContain(m![1]);
  });
  it.each(files.filter((f) => f.endsWith("/route.ts") && !f.includes("/api/health/")))("%s", (f) => { expect(read(f)).toMatch(/authorize\(|withDocument\(/); });
});

describe("roles", () => {
  const may = (p: Permission) => ROLES.filter((r) => hasPermission(r, p));
  it.each<[Permission, UserRole[]]>([
    ["settings:write", ["owner"]], ["ai:manage", ["owner"]],
    ["team:manage", ["owner", "finance_admin"]], ["payment:reverse", ["owner", "finance_admin"]], ["budget:write", ["owner", "finance_admin"]],
    ["audit:read", ["owner", "finance_admin", "supervisor", "auditor"]],
    ["payment:verify", ["owner", "finance_admin", "approver", "supervisor"]], ["invoice:approve", ["owner", "finance_admin", "approver", "supervisor"]],
    ["payment:write", ["owner", "finance_admin", "finance_operator"]], ["subscription:write", ["owner", "finance_admin", "finance_operator", "supervisor"]],
    ["report:export", ["owner", "finance_admin", "finance_operator", "approver", "supervisor", "auditor"]],
  ])("%s", (p, roles) => { expect(may(p)).toEqual(roles); });
  it("auditors and viewers can't change anything", () => {
    for (const r of ["auditor", "viewer"] as const) expect(PERMISSIONS.filter((p) => hasPermission(r, p) && !/:(read|export)$/.test(p))).toEqual([]);
  });
});

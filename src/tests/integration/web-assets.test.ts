import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import type { DB } from "@/db";
import * as s from "@/db/schema";
import type { Actor } from "@/server/domain/common";
import { createWebAsset, deleteWebAsset, normalizeDomain, renewWebAsset, updateWebAsset, type WebAssetInput } from "@/server/domain/web-assets";
import { getWebAsset, listProviders, listWebAssets } from "@/server/queries/web-assets";
import { assetState, expectedCharges, tenureLabel } from "@/lib/web-assets";
import { assetLeads, dueAssetReminder, sendAssetReminders } from "@/server/renewals/web-assets";
import { getDashboard } from "@/server/queries/dashboard";
import { forecastEntries } from "@/server/finance/spend";
import type { SessionContext } from "@/lib/auth/service";

let db: DB, owner: Actor, viewer: Actor, other: Actor;
const base: WebAssetInput = { kind: "domain", name: "example.test", status: "active", autoRenew: true, provider: "Registrar One", accountUsername: "demo-user", renewalCost: "11.50", currency: "USD", termMonths: 12, expiresOn: "2027-01-13" };
const add = (p: Partial<WebAssetInput> = {}, a = owner) => createWebAsset(a, { ...base, ...p });
const today = "2026-12-19";

beforeAll(async () => {
  ({ db } = await createTestDb());
  const a = await makeOrg(db, ["owner", "viewer"]);
  owner = a.actors.owner!; viewer = a.actors.viewer!;
  other = (await makeOrg(db, ["owner"])).actors.owner!;
});

describe("adding, changing, renewing and deleting", () => {
  it("cleans up domain names and refuses things that aren't domains", () => {
    expect(normalizeDomain(" https://Example.TEST/path?x=1 ")).toBe("example.test");
    expect(normalizeDomain("bücher.example")).toBe("bücher.example");
    for (const bad of ["", "example", "exa mple.test", "-a.test", "192.168.1.1", "a..test"]) expect(normalizeDomain(bad), bad).toBeNull();
  });

  it("keeps every column of the sheet", async () => {
    const { id } = await add({ name: "First.example.test", notes: "Landing page" });
    expect(await getWebAsset(owner.organizationId, id)).toMatchObject({
      kind: "domain", name: "first.example.test", status: "active", autoRenew: true, provider: "Registrar One", accountUsername: "demo-user",
      renewalCost: "11.500000", currencyCode: "USD", termMonths: 12, expiresOn: "2027-01-13", notes: "Landing page",
    });
    expect(await listProviders(owner.organizationId)).toEqual(["Registrar One"]);
    await updateWebAsset(owner, id, { ...base, name: "first.example.test", renewalCost: "12.00", autoRenew: false, notes: "" });
    expect(await getWebAsset(owner.organizationId, id)).toMatchObject({ renewalCost: "12.000000", autoRenew: false, notes: null });
  });

  it("lists a domain once, but allows the same hosting plan twice", async () => {
    await expect(add({ name: "FIRST.example.test" })).rejects.toThrow(/already on the list/);
    await add({ name: "first.example.test" }, other); // another organization
    await add({ kind: "hosting", name: "Shared hosting", termMonths: 1, expiresOn: "2027-02-01" });
    await add({ kind: "hosting", name: "Shared hosting", status: "cancelled", expiresOn: "2026-10-01" });
  });

  it.each([
    [{ renewalCost: "abc" }, /amount in USD/], [{ renewalCost: "1.234" }, /amount in USD/], [{ renewalCost: "-5" }, /amount in USD/], [{ provider: " " }, /provider/],
    [{ termMonths: 0 }, /Tenure/], [{ termMonths: NaN }, /Tenure/], [{ termMonths: 121 }, /Tenure/], [{ expiresOn: "" }, /date/], [{ expiresOn: "2027-02-30" }, /valid date/],
    [{ expiresOn: "0027-01-13" }, /year/], [{ kind: "server" }, /domain or hosting/], [{ status: "x" }, /status/], [{ currency: "ZZZ" }, /currency/i],
  ] as [Partial<WebAssetInput>, RegExp][])("refuses %j", async (patch, message) => { await expect(add({ name: "bad.example.test", ...patch })).rejects.toThrow(message); });

  it("renews once, however often the button is pressed", async () => {
    const { id } = await add({ name: "renew.example.test" });
    const renew = () => renewWebAsset(owner, id, { from: "2027-01-13", expiresOn: "2028-01-13", renewalCost: "13.00" });
    await renew();
    await expect(renew()).rejects.toThrow(/already updated/);
    expect(await getWebAsset(owner.organizationId, id)).toMatchObject({ expiresOn: "2028-01-13", renewalCost: "13.000000" });
    await expect(renewWebAsset(owner, id, { from: "2028-01-13", expiresOn: "2027-01-13", renewalCost: "13" })).rejects.toThrow(/later/);
  });

  it("deletes for good and remembers it in the audit log", async () => {
    const { id } = await add({ name: "gone.example.test" });
    await deleteWebAsset(owner, id);
    expect(await getWebAsset(owner.organizationId, id)).toBeNull();
    await expect(deleteWebAsset(owner, id)).rejects.toThrow(/doesn't exist/);
    const [e] = await db.select().from(s.auditEvents).where(and(eq(s.auditEvents.resourceId, id), eq(s.auditEvents.action, "web_asset.delete")));
    expect(e?.before).toMatchObject({ name: "gone.example.test", provider: "Registrar One" });
  });

  it("needs permission and never reaches another organization", async () => {
    const { id } = await add({ name: "mine.example.test" });
    for (const a of [viewer, other]) {
      const message = a === viewer ? /permission/ : /doesn't exist/;
      await expect(updateWebAsset(a, id, { ...base, name: "stolen.example.test" })).rejects.toThrow(message);
      await expect(renewWebAsset(a, id, { from: "2027-01-13", expiresOn: "2028-01-13", renewalCost: "1" })).rejects.toThrow(message);
      await expect(deleteWebAsset(a, id)).rejects.toThrow(message);
    }
    await expect(add({}, viewer)).rejects.toThrow(/permission/);
    expect(await getWebAsset(other.organizationId, id)).toBeNull();
    expect((await listWebAssets(other.organizationId, today)).rows.map((r) => r.name)).toEqual(["first.example.test"]);
  });
});

describe("what's running out", () => {
  it("derives the state from the date", () => {
    const a = { status: "active" as const, autoRenew: true, expiresOn: "2026-12-18", termMonths: 12 };
    expect(assetState(a, "2026-12-18")).toBe("active"); // still valid on its last day
    expect(assetState(a, today)).toBe("check");
    expect(assetState({ ...a, autoRenew: false }, today)).toBe("expired");
    expect(assetState({ ...a, status: "not_renewing" }, today)).toBe("expired");
    expect(assetState({ ...a, status: "cancelled" }, today)).toBe("cancelled");
    expect([1, 6, 12, 24, 18].map(tenureLabel)).toEqual(["1 month", "6 months", "1 year", "2 years", "18 months"]);
  });

  it("expects a charge every term, without drifting at month ends", () => {
    const monthly = { status: "active" as const, autoRenew: true, expiresOn: "2027-01-31", termMonths: 1 };
    expect(expectedCharges(monthly, today, "2027-04-30", today)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(expectedCharges({ ...monthly, status: "not_renewing" }, today, "2027-04-30", today)).toEqual([]);
    expect(expectedCharges({ ...monthly, autoRenew: false, expiresOn: "2026-12-01" }, today, "2027-04-30", today)).toEqual([]); // lapsed
  });

  it("filters, searches and adds up the next year", async () => {
    const org = await makeOrg(db, ["owner"]); const me = org.actors.owner!;
    await add({ name: "soon.example.test" }, me);
    await add({ name: "later.example.test", expiresOn: "2027-09-01", accountUsername: "second-user" }, me);
    await add({ name: "old.example.test", autoRenew: false, expiresOn: "2026-12-01" }, me);
    await add({ kind: "hosting", name: "VPS", termMonths: 6, renewalCost: "60", expiresOn: "2027-01-05" }, me);
    await add({ kind: "hosting", name: "Euro host", currency: "EUR", renewalCost: "20", expiresOn: "2027-03-01" }, me);
    await add({ name: "cancelled.example.test", status: "cancelled", expiresOn: "2026-12-25" }, me);
    const all = await listWebAssets(org.orgId, today);
    expect(all.rows.map((r) => r.name)).toEqual(["old.example.test", "VPS", "soon.example.test", "Euro host", "later.example.test", "cancelled.example.test"]);
    expect(all.counts).toEqual({ all: 6, domain: 4, hosting: 2, soon: 2, expired: 1 });
    expect(all.year).toEqual([{ currency: "USD", amount: "143" }, { currency: "EUR", amount: "20" }]); // 2×60 + 2×11.50
    expect((await listWebAssets(org.orgId, today, { q: "second" })).rows.map((r) => r.name)).toEqual(["later.example.test"]);
    expect((await listWebAssets(org.orgId, today, { view: "soon" })).rows.map((r) => r.name)).toEqual(["VPS", "soon.example.test"]);

    const d = await getDashboard({ organizationId: org.orgId, baseCurrency: "USD" } as SessionContext, today);
    expect(d.position).toMatchObject({ forecast30: "71.5", lapsed: 1, otherCurrencies: [] });
    expect(d.upcoming.map((u) => u.name)).toEqual(["VPS", "soon.example.test", "Euro host", "later.example.test"]);
    expect(d.horizon.forecast).toEqual([{ day: "2027-01-05", amount: "60" }, { day: "2027-01-13", amount: "11.5" }]);
    const f = await forecastEntries({ organizationId: org.orgId, baseCurrency: "USD" }, today, "2027-12-31", today);
    expect(f.filter((e) => e.asset!.name === "VPS").map((e) => e.date)).toEqual(["2027-01-05", "2027-07-05"]);
    expect(f.find((e) => e.currency === "EUR")?.base).toBeNull();
  });
});

describe("reminders", () => {
  const asset = { ...base, status: "active", expiresOn: "2027-01-13" } as unknown as typeof s.webAssets.$inferSelect;
  it("start earlier when nobody renews it automatically", () => {
    expect(assetLeads({ autoRenew: false, status: "active" })[0]).toBe(60);
    expect(dueAssetReminder({ ...asset, autoRenew: false }, "2026-11-20")).toBe("2027-01-13:60d");
    expect(dueAssetReminder(asset, "2026-11-20")).toBeNull();
    expect(dueAssetReminder(asset, today)).toBe("2027-01-13:30d");
    expect(dueAssetReminder(asset, "2027-01-14")).toBe("2027-01-13:after");
    expect(dueAssetReminder(asset, "2027-03-01")).toBeNull();
    expect(dueAssetReminder({ ...asset, status: "not_renewing", autoRenew: false }, "2027-01-12")).toBeNull();
    expect(dueAssetReminder({ ...asset, status: "not_renewing", autoRenew: true }, "2027-01-12")).toBe("2027-01-13:1d"); // would still be charged
  });

  it("send one message a day, each reminder once", async () => {
    const org = await makeOrg(db, ["owner", "finance_operator"]); const me = org.actors.owner!;
    const { id } = await add({ name: "one.example.test" }, me);
    const at = (d: string) => new Date(`${d}T09:00:00Z`);
    const inbox = () => db.select().from(s.notifications).where(eq(s.notifications.organizationId, org.orgId)).orderBy(s.notifications.createdAt);
    expect(await sendAssetReminders(db, org.orgId, at(today))).toBe(1);
    expect(await sendAssetReminders(db, org.orgId, at(today))).toBe(0);
    expect(await sendAssetReminders(db, org.orgId, at("2026-12-20"))).toBe(0);
    expect((await inbox())[0]).toMatchObject({ userId: me.userId, title: "one.example.test renews in 25 days", href: `/domains/${id}`, emailStatus: "queued" });
    await add({ name: "two.example.test", autoRenew: false, expiresOn: "2027-01-10" }, me);
    expect(await sendAssetReminders(db, org.orgId, at("2027-01-06"))).toBe(1); // 7 days for one, 7 (4 left) for two
    const last = (await inbox()).at(-1)!;
    expect(last.title).toBe("2 domains and hosting plans need attention");
    expect(last.body).toContain("two.example.test expires in 4 days");
    // Renewed: the next reminder belongs to the new date.
    await renewWebAsset(me, id, { from: "2027-01-13", expiresOn: "2028-01-13", renewalCost: "11.50" });
    expect(await sendAssetReminders(db, org.orgId, at("2027-01-13"))).toBe(1);
    expect((await inbox()).at(-1)!.title).toBe("Did one.example.test renew?".replace("Did one.example.test renew?", "two.example.test expired 3 days ago"));
    expect(await db.select().from(s.notifications).where(like(s.notifications.dedupeKey, "web-assets:%"))).toHaveLength(3);
  });
});

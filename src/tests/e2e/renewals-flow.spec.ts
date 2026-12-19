import { test, expect, type Page } from "@playwright/test";
import { totp } from "../../lib/security/totp";

// Fresh owner invitation for an empty org: E2E_RENEWALS_INVITE_TOKEN=<token> (from `npm run bootstrap`).
const token = process.env["E2E_RENEWALS_INVITE_TOKEN"];
const shots = process.env["E2E_SCREENSHOTS"];
const password = "Synthetic-Pass-123!";
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); };

const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const human = (date: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

async function addSubscription(page: Page, s: { name: string; amount: string; cycle?: string; anchor: string; notice: number; approval?: boolean }) {
  await page.goto("/subscriptions/new");
  await page.getByLabel("Vendor").selectOption({ label: "Northwind Cloud" });
  await page.getByLabel("Subscription name").fill(s.name);
  await page.getByLabel("Amount").fill(s.amount);
  if (s.cycle) await page.locator("[name=billingCycle]").selectOption(s.cycle);
  await page.locator("[name=anchorDate]").fill(s.anchor);
  await page.locator("[name=noticePeriodDays]").fill(String(s.notice));
  if (s.approval) await page.locator("[name=renewalMode]").selectOption("manual_approval");
  await page.getByRole("button", { name: "Add subscription" }).click();
  await expect(page.getByRole("heading", { name: s.name, level: 1 })).toBeVisible();
}

test.describe.serial("M4 renewals: schedule → approval → decision → invoice", () => {
  test.skip(!token, "E2E_RENEWALS_INVITE_TOKEN not set");
  let page: Page;
  const crm = iso(6), hosting = iso(45), design = iso(10);

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto(`/invite/${token}`);
    await page.getByLabel("Full name").fill("Rena Owner");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("button", { name: "Accept invitation" }).click();
    await expect(page).toHaveURL(/\/setup-mfa$/);
    const secret = (await page.getByText(/^([A-Z2-7]{4} ?)+$/).textContent())!.replace(/\s/g, "");
    await page.getByLabel("Verification code").fill(totp(secret));
    await page.getByRole("button", { name: "Turn on two-step verification" }).click();
    await page.getByRole("link", { name: "Continue to Veltrix" }).click();
    await expect(page.getByRole("heading", { name: "Financial position" })).toBeVisible();
    await page.goto("/vendors/new");
    await page.getByLabel("Vendor name").fill("Northwind Cloud");
    await page.getByRole("button", { name: "Add vendor" }).click();
    await expect(page.getByRole("heading", { name: "Northwind Cloud" })).toBeVisible();
  });
  test.afterAll(async () => { await page.close(); });

  test("schedules renewals as soon as subscriptions are added", async () => {
    await page.goto("/renewals");
    await expect(page.getByText("No renewals in the next 90 days")).toBeVisible();
    await addSubscription(page, { name: "Atlas CRM", amount: "240", anchor: crm, notice: 2, approval: true });
    await expect(page.getByRole("heading", { name: "Next billing dates" })).toBeVisible();
    await addSubscription(page, { name: "Hosting", amount: "1800", cycle: "annual", anchor: hosting, notice: 30 });
    await addSubscription(page, { name: "Design suite", amount: "75", anchor: design, notice: 5 });
    await page.goto("/renewals");
    await expect(page.getByRole("row", { name: /Atlas CRM/ }).first()).toContainText("4 days left to cancel");
    await expect(page.getByRole("row", { name: /Atlas CRM/ }).first()).toContainText("Awaiting approval");
    await expect(page.getByRole("row", { name: /Hosting/ })).toContainText("USD 1,800.00");
    await shot(page, "40-renewals");
  });

  test("shows billing dates and cancellation deadlines on a calendar", async () => {
    await page.goto(`/renewals?view=calendar&month=${crm.slice(0, 7)}`);
    await expect(page.getByRole("link", { name: "Atlas CRM", exact: true }).first()).toBeVisible();
    await expect(page.getByText("Expected this month:")).toBeVisible();
    await shot(page, "41-calendar");
    await page.goto(`/renewals?view=calendar&month=${iso(4).slice(0, 7)}`);
    await expect(page.getByRole("link", { name: /Cancel by: Atlas CRM/ }).first()).toBeVisible();
  });

  test("asks for approval and is decided from the queue", async () => {
    await page.goto("/approvals");
    await expect(page.getByRole("link", { name: /Approvals/ })).toContainText("1");
    await page.goto("/notifications");
    await expect(page.getByRole("button", { name: /Needs your approval: Atlas CRM/ })).toContainText("Unread");
    await page.goto("/approvals");
    const row = page.getByRole("listitem").filter({ hasText: "Atlas CRM renewal" });
    await expect(row).toContainText(`Last day to cancel: ${human(iso(4))}`);
    await shot(page, "42-approvals");
    await row.getByRole("button", { name: "Renew", exact: true }).click();
    await row.getByLabel("Note (optional)").fill("Sales team uses it daily");
    await row.getByRole("button", { name: "Renew", exact: true }).click();
    await expect(page.getByText("Nothing is waiting")).toBeVisible();
    await page.getByRole("link", { name: "Decided" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Atlas CRM renewal" })).toContainText("Sales team uses it daily");
  });

  test("puts a decision off, then renews at a new price", async () => {
    await page.goto("/renewals");
    await page.getByRole("row", { name: /Hosting/ }).getByRole("link", { name: "Hosting" }).click();
    await expect(page.getByRole("heading", { name: "Hosting renewal" })).toBeVisible();
    await shot(page, "43-renewal");
    await page.getByRole("button", { name: "Remind me later" }).click();
    await page.getByLabel("Remind me on").fill(iso(5));
    await page.getByRole("button", { name: "Set reminder" }).click();
    await expect(page.getByText(`Rena Owner put this off until ${human(iso(5))}.`)).toBeVisible();
    await page.getByRole("button", { name: "Renew at a new price" }).click();
    await page.getByLabel("New price (USD)").fill("1500");
    await page.getByRole("button", { name: "Confirm new price" }).click();
    await expect(page.getByText(/It stays a forecast until Northwind Cloud/)).toBeVisible();
    await expect(page.getByText("USD 300.00 less than first planned")).toBeVisible();
    await shot(page, "44-renewal-decided");
  });

  test("declining a renewal ends the subscription and says the vendor still has to be told", async () => {
    await page.goto("/renewals");
    await page.getByRole("row", { name: /Design suite/ }).first().getByRole("link", { name: "Design suite" }).click();
    await page.getByRole("button", { name: "Don't renew" }).click();
    await expect(page.getByText(/Veltrix doesn't do this for you/)).toBeVisible();
    await page.locator("form").getByRole("button", { name: "Don't renew" }).click();
    await expect(page.getByText(`Make sure it's cancelled with Northwind Cloud by ${human(iso(5))}.`)).toBeVisible();
    await page.getByRole("link", { name: "Design suite" }).click();
    await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
    await page.goto("/renewals");
    await expect(page.getByRole("row", { name: /Design suite/ })).toHaveCount(0);
  });

  test("a paid invoice settles the renewal", async () => {
    await page.goto("/invoices/new");
    await page.getByLabel("Vendor").selectOption({ label: "Northwind Cloud" });
    await page.locator("[name=subscriptionId]").selectOption({ label: "Atlas CRM" });
    await page.getByLabel("Invoice number").fill("NW-2001");
    await page.locator("[name=invoiceDate]").fill(iso(0));
    await page.locator("[name=periodStart]").fill(crm);
    await page.getByLabel("Line 1 description").fill("Atlas CRM");
    await page.getByLabel("Line 1 unit price").fill("240");
    await page.getByLabel("How it was paid").selectOption({ label: "Card" });
    await page.getByRole("button", { name: "Save as paid" }).click();
    await expect(page.getByRole("heading", { name: "Invoice NW-2001" })).toBeVisible();
    await expect(page.getByText("This invoice is a draft")).toHaveCount(0);
    await page.goto("/renewals");
    await page.getByRole("row", { name: /Atlas CRM/ }).filter({ hasText: "Paid" }).getByRole("link", { name: "Atlas CRM" }).click();
    await expect(page.getByText("The vendor billed this renewal:")).toContainText("It's paid.");
    await shot(page, "45-renewal-invoiced");
  });

  test("notifications and the dashboard reflect it", async () => {
    await page.goto("/notifications");
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
    const first = page.getByRole("button", { name: /Needs your approval: Atlas CRM/ });
    await expect(first).not.toContainText("Unread"); // already decided, so nobody is nagged about it
    await shot(page, "46-notifications");
    await first.click();
    await expect(page).toHaveURL(/\/approvals$/);
    await page.goto("/");
    await expect(page.getByRole("region", { name: "Upcoming renewals" }).getByRole("link", { name: /\bHosting\b/ }).first()).toBeVisible();
    await shot(page, "47-dashboard");
  });

  test("works on a phone", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [path, name] of [["/renewals?view=calendar", "48-phone-calendar"], ["/approvals?view=decided", "49-phone-approvals"], ["/renewals", "50-phone-renewals"]] as const) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await shot(page, name);
    }
  });
});

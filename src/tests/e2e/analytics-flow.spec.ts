import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { totp } from "../../lib/security/totp";

// Fresh owner invitation for an empty org: E2E_ANALYTICS_INVITE_TOKEN=<token> (from `npm run bootstrap`).
const token = process.env["E2E_ANALYTICS_INVITE_TOKEN"];
const shots = process.env["E2E_SCREENSHOTS"];
const password = "Synthetic-Pass-123!";
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function shot(page: Page, name: string) {
  if (!shots) return;
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
  await page.setViewportSize({ width: 375, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.screenshot({ path: `${shots}/${name}-phone.png`, fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  expect(overflow, `${name} scrolls sideways on a phone`).toBeLessThanOrEqual(0);
}

async function paidInvoice(page: Page, number: string, amount: string, date: string, currency?: string) {
  await page.goto("/invoices/new");
  await page.getByLabel("Vendor").selectOption({ label: "Northwind Cloud" });
  await page.getByLabel("Invoice number").fill(number);
  await page.locator("[name=invoiceDate]").fill(date);
  if (currency) await page.locator("[name=currency]").selectOption(currency);
  await page.getByLabel("Line 1 description").fill("Compute");
  await page.getByLabel("Line 1 unit price").fill(amount);
  await page.getByLabel("How it was paid").selectOption({ label: "Card" });
  await page.getByRole("button", { name: "Save as paid" }).click();
  await expect(page.getByRole("heading", { name: `Invoice ${number}` })).toBeVisible();
}

test.describe.serial("M5: domains, exchange rates, reports, budgets, exports", () => {
  test.skip(!token, "E2E_ANALYTICS_INVITE_TOKEN not set");
  let page: Page;
  const soon = iso(20);
  /** Anything the browser refused because of the security policy. */
  const blocked: string[] = [];
  const row = (name: RegExp) => page.getByRole("row", { name });

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on("console", (m) => { if (/content security policy/i.test(m.text())) blocked.push(m.text()); });
    await page.goto(`/invite/${token}`);
    await page.getByLabel("Full name").fill("Ana Owner");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("button", { name: "Accept invitation" }).click();
    await expect(page).toHaveURL(/\/setup-mfa$/);
    const secret = (await page.getByText(/^([A-Z2-7]{4} ?)+$/).textContent())!.replace(/\s/g, "");
    await page.getByLabel("Verification code").fill(totp(secret));
    await page.getByRole("button", { name: "Turn on two-step verification" }).click();
    await page.getByRole("link", { name: "Continue to Veltrix" }).click();
    await page.goto("/vendors/new");
    await page.getByLabel("Vendor name").fill("Northwind Cloud");
    await page.getByRole("button", { name: "Add vendor" }).click();
    await expect(page.getByRole("heading", { name: "Northwind Cloud" })).toBeVisible();
  });
  test.afterAll(async () => { await page.close(); });

  test("adds, edits, renews and deletes domains and hosting", async () => {
    await page.goto("/domains");
    await expect(page.getByText("No domains or hosting yet")).toBeVisible();
    await page.getByRole("link", { name: "Add domain or hosting" }).first().click();
    const fill = async (name: string, provider: string, cost: string, date: string) => {
      await page.getByLabel("Domain or hosting plan").fill(name);
      await page.getByLabel("Provider", { exact: true }).fill(provider);
      await page.getByLabel("Username").fill("ops-team");
      await page.getByLabel("Renewal cost").fill(cost);
      await page.getByLabel("Expiration or renewal date").fill(date);
    };
    await fill("https://Example-Shop.com/", "Registrar One", "11.98", soon);
    await shot(page, "60-domain-form");
    await page.getByRole("button", { name: "Add entry" }).click();
    await expect(page).toHaveURL(/\/domains$/);
    await expect(row(/example-shop\.com/)).toContainText("USD 11.98");

    await page.goto("/domains/new?kind=hosting");
    await fill("Web hosting Pro", "Host Two", "96", iso(200));
    await page.getByLabel("Auto-renew").selectOption("false");
    await page.getByRole("button", { name: "Add entry" }).click();
    await expect(row(/Web hosting Pro/)).toContainText("Disabled");
    await shot(page, "61-domains");

    await page.getByRole("link", { name: "Edit example-shop.com" }).locator("visible=true").click();
    await expect(page).toHaveURL(/\/domains\/[0-9a-f-]{36}$/);
    await page.getByLabel("Renewal cost", { exact: true }).fill("12.18");
    await page.getByLabel("Comments").fill("Main shop");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/domains$/);
    await expect(row(/example-shop\.com/)).toContainText("USD 12.18");
    await expect(row(/example-shop\.com/)).toContainText("Main shop");

    await page.getByRole("link", { name: /^Expiring soon/ }).click();
    await expect(row(/example-shop\.com/)).toBeVisible();
    await expect(row(/Web hosting Pro/)).toHaveCount(0);
    await page.getByRole("button", { name: "Mark example-shop.com as renewed" }).locator("visible=true").click();
    await expect(page.getByLabel("New expiration date").locator("visible=true")).toHaveValue(/^\d{4}-\d\d-\d\d$/);
    if (shots) await page.screenshot({ path: `${shots}/62-domain-renew.png` });
    await page.getByRole("button", { name: "Mark as renewed", exact: true }).locator("visible=true").click();
    await expect(page.getByText("Nothing expires soon")).toBeVisible();

    await page.goto("/domains?view=hosting");
    await page.getByRole("button", { name: "Delete Web hosting Pro" }).locator("visible=true").click();
    await page.getByRole("button", { name: "Delete", exact: true }).locator("visible=true").click();
    await expect(page.getByText("No hosting plans yet")).toBeVisible();
  });

  test("asks for an exchange rate instead of guessing one", async () => {
    await paidInvoice(page, "AN-1", "200", iso(0));
    await paidInvoice(page, "AN-2", "100", iso(0), "EUR");
    await page.goto("/reports");
    await expect(page.getByText("Not included in these totals: EUR 100.00")).toBeVisible();
    await expect(page.getByRole("row", { name: /Total paid/ })).toContainText("USD 200.00");
    await page.getByRole("link", { name: /Add a EUR rate/ }).click();
    await expect(page.getByLabel("Currency")).toHaveValue("EUR");
    await page.getByLabel("1 unit in USD").fill("1.10");
    await page.getByRole("button", { name: "Save rate" }).click();
    await expect(page.getByRole("row", { name: /EUR/ })).toContainText("1 EUR = 1.1 USD");
    await shot(page, "63-rates");
    await page.goto("/reports");
    await expect(page.getByRole("row", { name: /Total paid/ })).toContainText("USD 310.00");
    await expect(page.getByText(/EUR 100\.00 at 1\.1/)).toBeVisible();
    await shot(page, "64-spend");
    await page.goto("/reports?by=entry");
    await expect(page.getByRole("row", { name: /AN-2/ })).toContainText("USD 110.00");
    await shot(page, "65-entries");
  });

  test("forecasts renewals, domains included", async () => {
    await page.goto("/reports/forecast?months=12&by=entry");
    await expect(page.getByRole("heading", { name: "Reports" })).toBeVisible();
    await page.goto("/subscriptions/new");
    await page.getByLabel("Vendor").selectOption({ label: "Northwind Cloud" });
    await page.getByLabel("Subscription name").fill("Atlas CRM");
    await page.getByLabel("Amount").fill("40");
    await page.locator("[name=anchorDate]").fill(iso(3));
    await page.getByRole("button", { name: "Add subscription" }).click();
    await expect(page.getByRole("heading", { name: "Atlas CRM", level: 1 })).toBeVisible();
    await page.goto("/reports/forecast?months=3");
    await expect(page.getByRole("row", { name: /Atlas CRM/ })).toContainText("USD 120.00");
    await shot(page, "66-forecast");
  });

  test("budgets warn, change and stop", async () => {
    await page.goto("/budgets");
    await page.getByRole("link", { name: "Add budget" }).first().click();
    await page.getByLabel("Budget name").fill("Everything");
    await page.getByLabel(/Limit per period/).fill("300");
    await page.getByLabel("Repeats").selectOption("annual");
    await shot(page, "67-budget-form");
    await page.getByRole("button", { name: "Add budget" }).click();
    await expect(page.getByRole("heading", { name: "Everything", level: 1 })).toBeVisible();
    await expect(page.getByText("Over the limit").first()).toBeVisible();
    await page.getByLabel(/New limit/).fill("5000");
    await page.getByRole("button", { name: "Change limit" }).click();
    await expect(page.getByText("Within the limit")).toBeVisible();
    await shot(page, "68-budget");
    await page.goto("/budgets");
    await expect(page.getByRole("listitem").filter({ hasText: "Everything" })).toContainText("USD 310.00 paid of USD 5,000.00");
    await shot(page, "69-budgets");
  });

  test("exports match the page, and need a session", async ({ request }) => {
    await page.goto("/reports?by=vendor");
    const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download CSV" }).click()]);
    const text = readFileSync((await csv.path())!, "utf8");
    expect(text).toContain("Northwind Cloud");
    expect(text).toContain("310");
    const [xlsx] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Excel" }).click()]);
    expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
    if (shots) await xlsx.saveAs(`${shots}/spend.xlsx`);
    const anonymous = await request.get("/api/exports/spend?format=csv", { maxRedirects: 0 });
    expect(anonymous.status()).not.toBe(200);
  });

  test("the audit log shows who did what", async () => {
    await page.goto("/audit?area=planning");
    const entry = page.getByRole("listitem").filter({ hasText: "Changed a budget limit" });
    await expect(entry).toContainText("Ana Owner");
    await entry.getByText(/details?$/).click();
    await expect(entry).toContainText("5000");
    await expect(page.getByText("Exported a report").first()).toBeVisible();
    await expect(page.getByText("Deleted domain or hosting plan")).toHaveCount(0);
    await shot(page, "70-audit");
  });

  test("only runs the app's own scripts", async () => {
    const policy = (await page.goto("/"))!.headers()["content-security-policy"]!;
    expect(/script-src[^;]*/.exec(policy)![0]).not.toContain("unsafe-inline");
    await page.evaluate(() => { const x = document.createElement("div"); x.innerHTML = "<img src=x onerror='window.injected=1'>"; document.body.append(x); });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { injected?: number }).injected)).toBeUndefined();
    // Exactly the one planted above; nothing of ours was blocked on any page so far.
    expect(blocked.length).toBe(1);
  });
});

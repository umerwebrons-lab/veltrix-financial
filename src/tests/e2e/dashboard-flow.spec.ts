import { execFileSync } from "node:child_process";
import { test, expect, type Page } from "@playwright/test";
import { totp } from "../../lib/security/totp";

// Fresh owner invitation for an empty org, plus its slug: E2E_DASHBOARD_INVITE_TOKEN, E2E_DASHBOARD_SLUG, E2E_DASHBOARD_EMAIL.
const token = process.env["E2E_DASHBOARD_INVITE_TOKEN"], slug = process.env["E2E_DASHBOARD_SLUG"]!, email = process.env["E2E_DASHBOARD_EMAIL"]!;
const shots = process.env["E2E_SCREENSHOTS"];
const password = "Synthetic-Pass-123!";

async function shot(page: Page, name: string) {
  await page.waitForTimeout(1500); // let the entrance finish
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (shots) await page.screenshot({ path: `${shots}/${name}-phone.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(overflow, `${name} scrolls sideways on a phone`).toBeLessThanOrEqual(0);
}
const signIn = async (page: Page) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
};

test.describe.serial("Dashboard, month comparison, access levels and remembered devices", () => {
  test.skip(!token, "E2E_DASHBOARD_INVITE_TOKEN not set");
  let page: Page, secret: string;
  const problems: string[] = [];

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("console", (m) => { if (m.type() === "error" || /content security policy/i.test(m.text())) problems.push(m.text()); });
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto(`/invite/${token}`);
    await page.getByLabel("Full name").fill("Dana Owner");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("button", { name: "Accept invitation" }).click();
    await expect(page).toHaveURL(/\/setup-mfa$/);
    secret = (await page.getByText(/^([A-Z2-7]{4} ?)+$/).textContent())!.replace(/\s/g, "");
    await page.getByLabel("Verification code").fill(totp(secret));
    await page.getByRole("button", { name: "Turn on two-step verification" }).click();
    await page.getByRole("link", { name: "Continue to Veltrix" }).click();
    await expect(page.getByRole("heading", { name: "Financial position" })).toBeVisible();
    await shot(page, "70-dashboard-empty");
    execFileSync(process.execPath, ["--conditions=react-server", "--env-file-if-exists=.env.local", "--import", "tsx", "scripts/demo-data.ts", "--slug", slug], { stdio: "pipe" });
    await page.reload();
  });
  test.afterAll(async () => { await page.close(); });

  test("filters upcoming renewals by week, month, next month and type", async () => {
    const list = page.getByRole("region", { name: "Upcoming renewals" }), filter = (name: string) => page.getByRole("button", { name: new RegExp(`^${name} \\d+$`) });
    const count = async (name: string) => Number((await filter(name).textContent())!.match(/\d+$/)![0]);
    await expect(filter("All")).toHaveAttribute("aria-pressed", "true");
    expect(await list.getByRole("listitem").count()).toBe(await count("All"));
    await filter("Next 7 days").click();
    expect(await list.getByRole("listitem").count()).toBe(await count("Next 7 days"));
    await expect(list.getByRole("link", { name: /demo-shop\.example/ })).toBeVisible();
    await filter("Next month").click();
    expect(await list.getByRole("listitem").count()).toBe(await count("Next month"));
    await expect(list.getByRole("heading")).toHaveCount(1);
    await filter("All").click();
    await page.getByLabel("Type").selectOption("domain");
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await page.getByLabel("Type").selectOption("any");
  });

  test("the 3D chart turns, flattens and reads out every month", async () => {
    await shot(page, "71-dashboard");
    const chart = page.getByRole("group", { name: /Paid and expected per month/ }), scene = chart.locator("> div");
    const turn = () => scene.evaluate((e) => getComputedStyle(e).getPropertyValue("--ry"));
    const box = (await chart.boundingBox())!, before = await turn();
    await page.mouse.move(box.x + 200, box.y + 150);
    await page.mouse.down();
    await page.mouse.move(box.x + 320, box.y + 150, { steps: 6 });
    await page.mouse.up();
    expect(await turn()).not.toBe(before);
    await expect(page).toHaveURL(/\/$/); // turning it isn't a click on a month
    await page.getByRole("button", { name: "Flat" }).click();
    expect(await turn()).toBe("0deg");
    const months = chart.getByRole("link");
    await expect(months).toHaveCount(12);
    await months.nth(5).focus();
    await expect(months.nth(5)).toHaveAccessibleName(/USD [\d,.]+ paid/);
    await page.getByRole("button", { name: "Vendor" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Northwind Cloud" }).first()).toBeVisible();
  });

  test("shows what went up, what was cut and what only moved", async () => {
    await page.getByRole("link", { name: "Full comparison" }).click();
    await expect(page.getByRole("heading", { name: "Costs that went up" })).toBeVisible();
    const row = (name: string) => page.getByRole("listitem").filter({ hasText: name });
    await expect(row("Tasklane Teams")).toContainText("−USD 96.00");
    await expect(row("Tasklane Teams")).toContainText("Cancelled");
    await expect(row("Vaultline Security")).toContainText("Billed every year");
    await shot(page, "72-month");
    const file = page.waitForEvent("download");
    await page.getByRole("link", { name: "Excel" }).click();
    expect((await file).suggestedFilename()).toMatch(/^veltrix-month-\d{4}-\d{2}\.xlsx$/);
    await page.getByRole("link", { name: "Previous month" }).click();
    await expect(page.getByRole("link", { name: "Next month" })).toBeVisible();
  });

  test("a super admin can look at the dashboard as another access level", async () => {
    await page.goto("/");
    await page.getByLabel("View as").selectOption("supervisor");
    await expect(page.getByText("This is the dashboard supervisors see.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recent activity" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Access levels" })).toHaveCount(0);
    await page.getByLabel("View as").selectOption("viewer");
    await expect(page.getByText("This is the dashboard viewers see.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Upcoming renewals" })).toBeVisible();
    for (const hidden of ["Spending over time", "Recently paid", "Budgets", "Recent activity"]) await expect(page.getByRole("heading", { name: hidden, exact: true })).toHaveCount(0);
    await expect(page.getByText("Paid this month")).toHaveCount(0);
    await shot(page, "73-viewer");
  });

  test("remembers this device, skips the code, and can be forgotten again", async () => {
    const signOut = async () => { await page.goto("/"); await page.getByRole("button", { name: /Dana Owner/ }).click(); await page.getByRole("menuitem", { name: "Sign out" }).click(); await expect(page).toHaveURL(/\/login/); };
    await signOut();
    await shot(page, "74-login");
    await signIn(page);
    await expect(page).toHaveURL(/\/login\/mfa/);
    await page.getByLabel("Verification code").fill(totp(secret));
    await page.getByLabel("Remember this device for 30 days").check();
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByRole("heading", { name: "Financial position" })).toBeVisible();
    await signOut();
    await signIn(page);
    await expect(page.getByRole("heading", { name: "Financial position" })).toBeVisible(); // no code asked
    await page.getByRole("button", { name: /Dana Owner/ }).click();
    await page.getByRole("menuitem", { name: "Your account" }).click();
    await expect(page.getByText("This device")).toBeVisible();
    await shot(page, "75-account");
    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText("No remembered devices")).toBeVisible();
    await signOut();
    await signIn(page);
    await expect(page).toHaveURL(/\/login\/mfa/);
  });

  test("no script errors and nothing blocked by the security policy", () => { expect(problems).toEqual([]); });
});

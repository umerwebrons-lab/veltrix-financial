import { test, expect, type Page } from "@playwright/test";
import { totp } from "../../lib/security/totp";
import { smtpSink } from "../helpers/smtp";

// Fresh owner invitation: E2E_ACCOUNT_INVITE_TOKEN and E2E_ACCOUNT_EMAIL. The e-mail part also needs E2E_SMTP_PORT,
// with the app started with SMTP_URL=smtp://127.0.0.1:<that port>.
const token = process.env["E2E_ACCOUNT_INVITE_TOKEN"], email = process.env["E2E_ACCOUNT_EMAIL"]!, smtpPort = Number(process.env["E2E_SMTP_PORT"] ?? 0);
const shots = process.env["E2E_SCREENSHOTS"];
const FIRST = "Synthetic-Pass-123!", SECOND = "Another-Pass-456!", THIRD = "Third-Pass-78910!";
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(900); await page.screenshot({ path: `${shots}/${name}.png` }); } };

test.describe("logo files", () => {
  for (const [path, type] of [["/icon.svg", "image/svg+xml"], ["/favicon.ico", "image/x-icon"], ["/apple-icon.png", "image/png"], ["/manifest.webmanifest", "application/manifest+json"], ["/brand/icon-512.png", "image/png"]] as const) {
    test(`${path} is served without signing in`, async ({ request }) => {
      const r = await request.get(path, { maxRedirects: 0 });
      expect(r.status()).toBe(200);
      expect(r.headers()["content-type"]).toContain(type);
    });
  }
  test("look-alike paths still need a session", async ({ request }) => {
    for (const p of ["/icon.svgx", "/manifest", "/brandx", "/reports"]) expect((await request.get(p, { maxRedirects: 0 })).status(), p).toBe(307);
  });
});

test.describe.serial("password, error pages and logo", () => {
  test.skip(!token, "E2E_ACCOUNT_INVITE_TOKEN not set");
  let page: Page, secret: string;
  const problems: string[] = [];
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("console", (m) => { if (/content security policy|hydrat/i.test(m.text())) problems.push(m.text()); });
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto(`/invite/${token}`);
    await page.getByLabel("Full name").fill("Avery Owner");
    await page.getByLabel("Password", { exact: true }).fill(FIRST);
    await page.getByLabel("Confirm password").fill(FIRST);
    await page.getByRole("button", { name: "Accept invitation" }).click();
    secret = (await page.getByText(/^([A-Z2-7]{4} ?)+$/).textContent())!.replace(/\s/g, "");
    await page.getByLabel("Verification code").fill(totp(secret));
    await page.getByRole("button", { name: "Turn on two-step verification" }).click();
    await page.getByRole("link", { name: "Continue to Veltrix" }).click();
    await expect(page.getByRole("heading", { name: "Financial position" })).toBeVisible();
  });
  test.afterAll(async () => { await page.close(); });

  test("changes the password and stays signed in here", async () => {
    await page.goto("/account");
    const change = async (current: string, next: string, confirm = next) => {
      await page.getByLabel("Current password").fill(current);
      await page.getByLabel("New password", { exact: true }).fill(next);
      await page.getByLabel("Confirm new password").fill(confirm);
      await page.getByRole("button", { name: "Change password" }).click();
    };
    await change(FIRST, SECOND, THIRD);
    await expect(page.getByText("The new passwords don't match.")).toBeVisible();
    await change(THIRD, SECOND);
    await expect(page.getByText("Current password is incorrect.")).toBeVisible();
    await change(FIRST, SECOND);
    await expect(page.getByText("Password changed.")).toBeVisible();
    await shot(page, "80-account");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();
  });

  test("a missing page says so, with the menu still there", async () => {
    await page.goto("/subscriptions/00000000-0000-4000-8000-000000000000");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
    await shot(page, "81-not-found");
    await page.goto("/no-such-page");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await page.setViewportSize({ width: 375, height: 800 });
    await page.getByRole("link", { name: "Go to the dashboard" }).click();
    await expect(page.getByRole("link", { name: "Veltrix, dashboard" })).toBeVisible();
    await shot(page, "82-phone");
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("a forgotten password is replaced through the e-mailed link", async ({ browser }) => {
    test.skip(!smtpPort, "E2E_SMTP_PORT not set");
    const sink = await smtpSink(smtpPort), fresh = await (await browser.newContext()).newPage();
    try {
      await fresh.goto("/login");
      await shot(fresh, "83-login");
      await fresh.getByRole("link", { name: "Forgot your password?" }).click();
      const ask = async (address: string) => { await fresh.getByLabel("Work email").fill(address); await fresh.getByRole("button", { name: "Send link" }).click(); await expect(fresh.getByText("has an account, a link is on its way")).toBeVisible(); };
      await ask("stranger@e2e.test");
      await fresh.goto("/forgot-password");
      await ask(email);
      await expect.poll(() => sink.messages.length).toBe(1);
      expect(sink.messages[0]!.to).toBe(email);
      const path = /\/reset-password\/[\w-]+/.exec(sink.messages[0]!.text)![0];
      await fresh.goto(path);
      await fresh.getByLabel("New password", { exact: true }).fill(THIRD);
      await fresh.getByLabel("Confirm new password").fill(THIRD);
      await shot(fresh, "84-reset");
      await fresh.getByRole("button", { name: "Change password" }).click();
      await expect(fresh.getByText("Password changed. Sign in with the new one.")).toBeVisible();
      await fresh.getByLabel("Work email").fill(email);
      await fresh.getByLabel("Password", { exact: true }).fill(THIRD);
      await fresh.getByRole("button", { name: "Sign in" }).click();
      await expect(fresh).toHaveURL(/\/login\/mfa$/); // the code is still asked for
      await fresh.goto(path);
      await expect(fresh.getByRole("heading", { name: "This link can't be used" })).toBeVisible();
      await page.goto("/account"); // the old session ended
      await expect(page).toHaveURL(/\/login/);
    } finally { await sink.close(); await fresh.context().close(); }
  });

  test("no script errors or blocked content on the way", () => { expect(problems).toEqual([]); });
});

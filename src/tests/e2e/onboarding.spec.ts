import { test, expect } from "@playwright/test";
import { totp } from "../../lib/security/totp";

// Requires a fresh owner invitation token: E2E_INVITE_TOKEN=<token> (from `npm run bootstrap`).
const inviteToken = process.env["E2E_INVITE_TOKEN"];
const invitePath = inviteToken ? `/invite/${inviteToken}` : undefined;
const email = process.env["E2E_EMAIL"] ?? "owner@demo.test";
const password = "Synthetic-Pass-123!";
const shots = process.env["E2E_SCREENSHOTS"];

test.describe.serial("invitation → MFA → dashboard → sign out → MFA sign in", () => {
  test.skip(!invitePath, "E2E_INVITE_TOKEN not set");
  let secret = "";

  test("unauthenticated users are redirected to sign in", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Sign in to Veltrix" })).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/01-login.png`, fullPage: true });
  });

  test("accepts the invitation and enrolls MFA", async ({ page }) => {
    await page.goto(invitePath!);
    await expect(page.getByRole("heading", { name: /Join / })).toBeVisible();
    await page.getByLabel("Full name").fill("Olivia Owner");
    await page.getByLabel("Password", { exact: true }).fill("short");
    await page.getByLabel("Confirm password").fill("short");
    await page.getByRole("button", { name: "Accept invitation" }).click();
    // Browser blocks submission (minLength); the server enforces the same policy independently.
    expect(await page.getByLabel("Password", { exact: true }).evaluate((el: HTMLInputElement) => el.validity.tooShort)).toBe(true);
    await expect(page).toHaveURL(/\/invite\//);

    await page.getByLabel("Full name").fill("Olivia Owner");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("button", { name: "Accept invitation" }).click();

    await expect(page).toHaveURL(/\/setup-mfa$/);
    const key = page.getByText(/^([A-Z2-7]{4} ?)+$/);
    await expect(key).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/02-setup-mfa.png`, fullPage: true });
    secret = (await key.textContent())!.replace(/\s/g, "");

    // App routes stay blocked until MFA is complete.
    await page.goto("/");
    await expect(page).toHaveURL(/\/setup-mfa$/);
    await expect(page.getByText(/^([A-Z2-7]{4} ?)+$/)).toBeVisible();
    secret = (await page.getByText(/^([A-Z2-7]{4} ?)+$/).textContent())!.replace(/\s/g, "");

    await page.getByLabel("Verification code").fill(totp(secret));
    await page.getByRole("button", { name: "Turn on two-step verification" }).click();
    await expect(page.getByText("Save these recovery codes")).toBeVisible();
    await page.getByRole("link", { name: "Continue to Veltrix" }).click();

    await expect(page.getByRole("heading", { name: "Financial position" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Subscriptions" })).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/03-dashboard.png`, fullPage: true });

    await page.getByRole("link", { name: "Renewals" }).click();
    await expect(page.getByText("This module isn't built yet")).toBeVisible();
  });

  test("signs out, then signs in with password + TOTP", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill("Wrong-Password-999");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Invalid email or password.")).toBeVisible();

    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/login\/mfa$/);
    // Wait for the next TOTP window so the code differs from the enrollment code (no replay ambiguity).
    await page.getByLabel("Verification code").fill(totp(secret, Date.now() + 30_000));
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByRole("heading", { name: "Financial position" })).toBeVisible();

    await page.getByRole("button", { name: /Olivia Owner/ }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
  });
});

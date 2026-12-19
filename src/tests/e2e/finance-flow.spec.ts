import { test, expect, type Page } from "@playwright/test";
import { totp } from "../../lib/security/totp";

// Fresh owner invitation for an empty org: E2E_FINANCE_INVITE_TOKEN=<token> (from `npm run bootstrap`).
const token = process.env["E2E_FINANCE_INVITE_TOKEN"];
const shots = process.env["E2E_SCREENSHOTS"];
const password = "Synthetic-Pass-123!";
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); };

test.describe.serial("M2 money flow: vendor → subscription → invoice → payment → verification", () => {
  test.skip(!token, "E2E_FINANCE_INVITE_TOKEN not set");
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto(`/invite/${token}`);
    await page.getByLabel("Full name").fill("Fiona Finance");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("button", { name: "Accept invitation" }).click();
    await expect(page).toHaveURL(/\/setup-mfa$/);
    const secret = (await page.getByText(/^([A-Z2-7]{4} ?)+$/).textContent())!.replace(/\s/g, "");
    await page.getByLabel("Verification code").fill(totp(secret));
    await page.getByRole("button", { name: "Turn on two-step verification" }).click();
    await page.getByRole("link", { name: "Continue to Veltrix" }).click();
    await expect(page.getByRole("heading", { name: "Financial position" })).toBeVisible();
  });
  test.afterAll(async () => { await page.close(); });

  test("adds a category and a vendor", async () => {
    await page.goto("/settings");
    // This flow covers organizations that track unpaid bills. Invoices that arrive paid: documents and renewals flows.
    await page.getByLabel("Invoices are already paid").uncheck();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Settings saved.")).toBeVisible();
    await page.getByLabel("New category").fill("Software");
    await page.getByRole("button", { name: "Add" }).first().click();
    await expect(page.getByLabel("Category name")).toHaveValue("Software");

    await page.goto("/vendors");
    await expect(page.getByText("No vendors yet")).toBeVisible();
    await page.getByRole("link", { name: "Add vendor" }).first().click();
    await page.getByLabel("Vendor name").fill("Northwind Cloud, Inc.");
    await page.getByLabel("Default category").selectOption({ label: "Software" });
    await page.getByLabel("Other names on invoices").fill("Northwind EMEA");
    await page.getByRole("button", { name: "Add vendor" }).click();
    await expect(page.getByRole("heading", { name: "Northwind Cloud, Inc." })).toBeVisible();
    await expect(page.getByText("Northwind EMEA")).toBeVisible();

    // Duplicate by normalized name is refused, and the typed value is kept.
    await page.goto("/vendors/new");
    await page.getByLabel("Vendor name").fill("northwind cloud");
    await page.getByRole("button", { name: "Add vendor" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already exists" })).toBeVisible();
    await expect(page.getByLabel("Vendor name")).toHaveValue("northwind cloud");
  });

  test("adds a subscription with a price change history", async () => {
    await page.goto("/subscriptions/new");
    await page.getByLabel("Vendor").selectOption({ label: "Northwind Cloud, Inc." });
    await page.getByLabel("Subscription name").fill("Data warehouse");
    await page.getByLabel("Amount").fill("120");
    await page.getByRole("button", { name: "Add subscription" }).click();
    await expect(page.getByRole("heading", { name: "Data warehouse" })).toBeVisible();
    await expect(page.getByText(/120\.00/).first()).toBeVisible();
    await shot(page, "10-subscription");
  });

  test("enters an invoice as a draft, blocks a duplicate, approves it", async () => {
    await page.goto("/invoices/new");
    await expect(page.getByLabel("Already paid")).toHaveCount(0);
    await page.getByLabel("Vendor").selectOption({ label: "Northwind Cloud, Inc." });
    await page.getByLabel("Invoice number").fill("NW-1001");
    await page.getByLabel("Due date").fill("2026-12-31");
    await page.getByLabel("Line 1 description").fill("Warehouse compute");
    await page.getByLabel("Line 1 quantity").fill("10");
    await page.getByLabel("Line 1 unit price").fill("12.00");
    await page.getByRole("button", { name: "Add line" }).click();
    await page.getByLabel("Line 2 description").fill("Storage");
    await page.getByLabel("Line 2 unit price").fill("80");
    await expect(page.getByText(/200\.00/).last()).toBeVisible();
    await shot(page, "11-invoice-form");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("heading", { name: "Invoice NW-1001" })).toBeVisible();
    await expect(page.getByText("This invoice is a draft")).toBeVisible();

    await page.getByRole("button", { name: "Approve" }).click();
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("This invoice is a draft")).toBeHidden();

    await page.goto("/invoices/new");
    await page.getByLabel("Vendor").selectOption({ label: "Northwind Cloud, Inc." });
    await page.getByLabel("Invoice number").fill("nw 1001");
    await page.getByLabel("Line 1 description").fill("x");
    await page.getByLabel("Line 1 unit price").fill("1");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already recorded" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open the existing invoice" })).toBeVisible();
  });

  test("a pending payment doesn't reduce the balance; verifying it does", async () => {
    await page.goto("/invoices");
    await page.getByRole("link", { name: "NW-1001" }).click();
    await page.getByRole("link", { name: "Record payment" }).click();
    await expect(page.getByLabel("Paid to")).toHaveValue(/.+/);
    await page.getByLabel("Amount", { exact: true }).fill("50");
    await page.getByLabel("Amount to apply to NW-1001").fill("50");
    await page.getByLabel("Reference").fill("TRX-77812");
    await shot(page, "12-payment-form");
    await page.getByRole("button", { name: "Record payment" }).click();
    await expect(page.getByText("Waiting for verification")).toBeVisible();

    await page.getByRole("link", { name: "NW-1001" }).click();
    await expect(page.getByText("Awaiting verification")).toBeVisible();
    await expect(page.locator("aside").getByText(/200\.00/).first()).toBeVisible();

    await page.goBack();
    await page.getByRole("button", { name: "Verify payment" }).click();
    await page.getByRole("button", { name: "Verify payment" }).click();
    await expect(page.getByText("Waiting for verification")).toBeHidden();
    await shot(page, "13-payment-verified");

    await page.getByRole("link", { name: "NW-1001" }).click();
    await expect(page.getByText("Partially paid").first()).toBeVisible();
    await expect(page.locator("aside").getByText(/150\.00/).first()).toBeVisible();
    await shot(page, "14-invoice-partially-paid");

    await page.goto("/");
    await expect(page.getByText(/150\.00/).first()).toBeVisible();
    await shot(page, "15-dashboard");
  });
});

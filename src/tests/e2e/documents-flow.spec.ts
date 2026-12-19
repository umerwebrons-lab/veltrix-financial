import { test, expect, type Page } from "@playwright/test";
import { totp } from "../../lib/security/totp";
import { textPdf, scannedPdf, invoiceLines } from "../helpers/pdf";

// Fresh owner invitation for an empty org: E2E_DOCS_INVITE_TOKEN=<token> (from `npm run bootstrap`).
const token = process.env["E2E_DOCS_INVITE_TOKEN"];
const shots = process.env["E2E_SCREENSHOTS"];
const password = "Synthetic-Pass-123!";
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

test.describe.serial("M3 documents: upload → read → review → paid invoice", () => {
  test.skip(!token, "E2E_DOCS_INVITE_TOKEN not set");
  let page: Page;

  const upload = async (name: string, buffer: Buffer, mimeType = "application/pdf") => {
    await page.goto("/documents");
    await page.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer });
  };
  const openWhenRead = async (name: string) => {
    await expect(page.getByRole("row", { name: new RegExp(name) }).getByText(/Ready to confirm|Needs review/)).toBeVisible({ timeout: 30_000 });
    await page.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { name: "Invoice details" })).toBeVisible();
  };

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(`/invite/${token}`);
    await page.getByLabel("Full name").fill("Dora Documents");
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

  test("refuses a file that only pretends to be a PDF", async () => {
    await upload("fake.pdf", Buffer.from("<html><script>alert(1)</script></html>"));
    await expect(page.getByRole("alert").filter({ hasText: "Only PDF, PNG, JPEG, WebP" })).toBeVisible();
  });

  test("reads a PDF from an unknown vendor, then recognizes it once the vendor is added", async () => {
    await upload("northwind-nov.pdf", await textPdf(invoiceLines()));
    await openWhenRead("northwind-nov.pdf");
    await expect(page.getByText("isn't a vendor here yet", { exact: false }).first()).toBeVisible();
    await expect(page.getByLabel("Vendor")).toHaveValue("");
    const reviewUrl = page.url();

    await page.getByRole("link", { name: "Add it" }).click();
    await expect(page.getByLabel("Vendor name")).toHaveValue("Northwind Cloud, Inc.");
    await page.getByRole("button", { name: "Add vendor" }).click();
    await expect(page.getByRole("heading", { name: "Northwind Cloud, Inc." })).toBeVisible();

    await page.goto(reviewUrl);
    await page.getByRole("button", { name: "Read again" }).click();
    await page.getByRole("button", { name: "Read again" }).click();
    await expect(page.getByLabel("Vendor").locator("option:checked")).toHaveText("Northwind Cloud, Inc.");
  });

  test("pre-fills the form, shows the page image, and saves a paid invoice linked to the file", async () => {
    await expect(page.getByLabel("Invoice number")).toHaveValue("NW-2026-0042");
    await expect(page.getByLabel("Invoice date")).toHaveValue("2026-11-03");
    await expect(page.getByLabel("Due date")).toHaveValue("2026-12-03");
    await expect(page.getByLabel("Currency")).toHaveValue("USD");
    await expect(page.getByLabel("Tax")).toHaveValue("250");
    const img = page.getByAltText("Page 1 of northwind-nov.pdf");
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(500);
    await page.mouse.wheel(0, -5000);
    await shot(page, "20-document-review");

    await expect(page.getByLabel("Already paid")).toBeChecked();
    await expect(page.getByLabel("Paid on")).toHaveValue("2026-11-03");
    await expect(page.getByText("No payment date on the document, so the invoice date is used.")).toBeVisible();
    await page.getByLabel("How it was paid").selectOption({ label: "Card" });
    await page.getByRole("button", { name: "Save as paid" }).click();
    await expect(page.getByRole("heading", { name: "Invoice NW-2026-0042" })).toBeVisible();
    await expect(page.getByText("This invoice is a draft")).toHaveCount(0);
    await expect(page.locator("aside").getByText("3 Nov 2026, Card")).toBeVisible();
    await expect(page.getByRole("row", { name: /Card Verified USD 1,500\.00/ })).toBeVisible();
    await shot(page, "24-invoice-paid");
    await page.getByRole("link", { name: "View document" }).click();
    await expect(page.getByText("Linked to invoice NW-2026-0042")).toBeVisible();
  });

  test("reads a scan with local OCR and warns that the invoice is already recorded", async () => {
    await upload("scan-copy.pdf", await scannedPdf(invoiceLines()));
    await openWhenRead("scan-copy.pdf");
    await expect(page.getByText("local text recognition (OCR)", { exact: false })).toBeVisible();
    await expect(page.getByText("Invoice NW-2026-0042 from this vendor is already recorded")).toBeVisible();
    await expect(page.getByLabel("How it was paid").locator("option:checked")).toHaveText("Card"); // as this vendor was paid last time
    await page.getByRole("button", { name: "Save as paid" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already recorded" })).toBeVisible();

    await page.getByRole("button", { name: "Reject" }).click();
    await page.getByLabel("Reason").fill("Scan of an invoice we already have");
    await page.getByRole("button", { name: "Reject" }).click();
    await expect(page.getByText("Scan of an invoice we already have")).toBeVisible();
  });

  test("reads the printed payment date and card, and nothing ends up due", async () => {
    await upload("northwind-dec.pdf", await textPdf([
      "Northwind Cloud, Inc.", "INVOICE", "Invoice number: NW-2026-0050", "Invoice date: 1 December 2026", "Due date: 1 December 2026",
      "Subtotal USD 100.00", "Tax USD 20.00", "Total USD 120.00", "Payment method: Visa ending in 4242", "Paid on 2 December 2026", "Balance USD 0.00",
    ]));
    await openWhenRead("northwind-dec.pdf");
    await expect(page.getByLabel("Paid on")).toHaveValue("2026-12-02");
    await expect(page.getByText("Read from the document.")).toBeVisible();
    await expect(page.getByLabel("Paid from")).toHaveValue("Visa 4242");
    await page.getByLabel("Paid on").scrollIntoViewIfNeeded();
    await shot(page, "25-document-paid");
    await page.getByRole("button", { name: "Save as paid" }).click();
    await expect(page.getByRole("heading", { name: "Invoice NW-2026-0050" })).toBeVisible();

    await page.goto("/invoices");
    await expect(page.getByRole("row", { name: /NW-2026-0050/ }).getByText("Paid", { exact: true })).toBeVisible();
    await expect(page.getByText("Overdue", { exact: true })).toHaveCount(1); // only the filter tab
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Recently paid" })).toBeVisible();
    await expect(page.getByText("0 invoices past due")).toBeVisible();
    await expect(page.getByText("NW-2026-0050")).toBeVisible();
    await shot(page, "26-dashboard-paid");
  });

  test("an invoice added as unpaid can be marked as paid, and voiding it undoes the payment", async () => {
    const draft = async (number: string) => {
      await page.goto("/invoices/new");
      await page.getByLabel("Vendor").selectOption({ label: "Northwind Cloud, Inc." });
      await page.getByLabel("Invoice number").fill(number);
      await page.getByLabel("Line 1 description").fill("Support");
      await page.getByLabel("Line 1 unit price").fill("30");
      await page.getByLabel("Already paid").uncheck();
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page.getByText("This invoice is a draft")).toBeVisible();
    };
    const form = page.locator("main form");
    await draft("NW-3001");
    await page.getByRole("button", { name: "Approve as unpaid" }).click();
    await form.getByRole("button", { name: "Approve" }).click();
    await expect(page.locator("aside").getByText("Balance due")).toBeVisible();
    await page.getByRole("button", { name: "Mark as paid" }).click();
    await page.getByLabel("How it was paid").selectOption({ label: "Bank transfer" });
    await shot(page, "27-mark-as-paid");
    await form.getByRole("button", { name: "Mark as paid" }).click();
    await expect(page.locator("aside").getByText(/Bank transfer/)).toBeVisible();

    await page.getByRole("button", { name: "Void invoice" }).click();
    await expect(page.getByText(/The payment recorded with it is reversed too/)).toBeVisible();
    await page.getByLabel("Reason").fill("Wrong amount");
    await form.getByRole("button", { name: "Void invoice" }).click();
    await expect(page.getByText(/^Voided/)).toBeVisible();
    await expect(page.getByText("Allocation reversed")).toBeVisible();

    await draft("NW-3002");
    await page.getByRole("button", { name: "Approve as paid" }).click();
    await page.getByLabel("How it was paid").selectOption({ label: "Card" });
    await form.getByRole("button", { name: "Approve as paid" }).click();
    await expect(page.getByText("This invoice is a draft")).toHaveCount(0);
    await expect(page.locator("aside").getByText(/, Card$/)).toBeVisible();
  });

  test("leaves unclear values empty and says why", async () => {
    await upload("unclear.pdf", await textPdf([
      "Northwind Cloud, Inc.", "INVOICE", "Invoice number: NW-2026-0077", "Invoice date: 03/04/2026", "Subtotal $80.00", "Tax $8.00", "Total $90.00",
    ]));
    await openWhenRead("unclear.pdf");
    await expect(page.getByLabel("Invoice date")).toHaveValue("");
    await expect(page.getByText("could be 3 April 2026 or 4 March 2026", { exact: false })).toBeVisible();
    await expect(page.getByText("Subtotal 80.00 + tax 8.00 = 88.00, but the total is 90.00.")).toBeVisible();
    await expect(page.getByText("The form's total doesn't match", { exact: false })).toBeVisible();
    await expect.poll(() => page.getByAltText("Page 1 of unclear.pdf").evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(500);
    await shot(page, "21-document-unclear");
  });

  test("uploading the same file again opens the existing one", async () => {
    await upload("renamed.pdf", await (await page.request.get(await page.getByRole("link", { name: "Download" }).getAttribute("href").then((h) => h!))).body());
    await expect(page.getByText("Already uploaded.")).toBeVisible();
    await shot(page, "22-documents");
  });

  test("serves files only to signed-in members, as downloads", async ({ playwright, baseURL }) => {
    await page.getByRole("link", { name: "Open it" }).click();
    const href = (await page.getByRole("link", { name: "Download" }).getAttribute("href"))!;
    const mine = await page.request.get(href);
    expect(mine.headers()["content-disposition"]).toMatch(/^attachment;/);
    expect(mine.headers()["x-content-type-options"]).toBe("nosniff");
    const anon = await playwright.request.newContext({ baseURL });
    expect((await anon.get(href)).status()).toBe(401);
    expect((await anon.get(href.replace("/file", "/preview"))).status()).toBe(401);
    await anon.dispose();
  });

  test("shows how documents were read and saves AI settings", async () => {
    await page.goto("/ai-usage");
    await expect(page.getByText("Not connected")).toBeVisible();
    await page.getByLabel("Daily limit (neurons)").fill("3000");
    await page.getByRole("button", { name: "Save AI settings" }).click();
    await expect(page.getByText("AI settings saved.")).toBeVisible();
    await expect(page.getByText("of 3,000 neurons")).toBeVisible();
    await shot(page, "23-ai-usage");
  });
});

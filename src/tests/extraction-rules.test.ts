import { describe, expect, it } from "vitest";
import {
  parseInvoiceText, findDates, findMoney, parseNumber, mergeExtractions, emptyExtraction, fromAiOutput, isConfident, weakFields,
  numberShape, reviewRemarks, type VendorProfile, type AiInvoiceJson, readPayment
} from "@/server/extraction/rules";
import { sniffType, safeDisplayName, imageDimensions } from "@/lib/files";
import { neuronsFor, parseModelOutput, clipForModel } from "@/server/extraction/ai";
import { learnAnchors } from "@/server/extraction/pipeline";

// All vendors, numbers and amounts here are synthetic.
const vendor = (over: Partial<VendorProfile> = {}): VendorProfile => ({
  id: "v1", name: "Northwind Cloud Inc.", names: ["northwind cloud", "northwind cloud inc"], anchors: [], numberShapes: [],
  templateCurrency: null, defaultCurrency: "USD", ...over,
});
const read = (text: string, vendors: VendorProfile[] = [vendor()]) => parseInvoiceText(text, { source: "text", vendors });
const val = (t: string, f: Parameters<typeof weakFields>[0] extends never ? never : keyof ReturnType<typeof emptyExtraction>["fields"], vendors?: VendorProfile[]) => read(t, vendors).fields[f].value;

const CLEAN = `Northwind Cloud, Inc.
INVOICE
Invoice number: NW-2026-0042
Invoice date: 3 November 2026
Due date: 2026-12-03
Billing period: 1 Nov 2026 - 30 Nov 2026
Description Qty Unit price Amount
Pro plan 10 100.00 1,000.00
Support 1 250.00 250.00
Subtotal USD 1,250.00
VAT (20%) USD 250.00
Total due USD 1,500.00`;

describe("clean invoice", () => {
  const ex = read(CLEAN);
  it("reads every field and is ready to confirm", () => {
    const v = Object.fromEntries(Object.entries(ex.fields).map(([k, f]) => [k, f.value]));
    expect(v).toEqual({
      vendor: "Northwind Cloud Inc.", invoiceNumber: "NW-2026-0042", invoiceDate: "2026-11-03", dueDate: "2026-12-03",
      periodStart: "2026-11-01", periodEnd: "2026-11-30", currency: "USD", subtotal: "1250.00", taxAmount: "250.00", totalAmount: "1500.00",
    });
    expect(ex.vendorId).toBe("v1");
    expect(ex.flags).toEqual([]);
    expect(isConfident(ex)).toBe(true);
  });
});

describe("never guesses", () => {
  it("leaves an ambiguous numeric date empty and explains both readings", () => {
    const ex = read(CLEAN.replace("3 November 2026", "03/04/2026"));
    expect(ex.fields.invoiceDate.value).toBeNull();
    expect(ex.flags).toContain("ambiguous_date");
    expect(ex.notes.join(" ")).toMatch(/3 April 2026 or 4 March 2026/);
    expect(isConfident(ex)).toBe(false);
  });
  it("reads a numeric date when only one order is possible", () => {
    expect(val(CLEAN.replace("3 November 2026", "25/11/2026"), "invoiceDate")).toBe("2026-11-25");
    expect(val(CLEAN.replace("3 November 2026", "11/25/2026"), "invoiceDate")).toBe("2026-11-25");
  });
  it("doesn't treat a bare $ as certain USD", () => {
    const ex = read(CLEAN.replaceAll("USD ", "$"));
    expect(ex.fields.currency.confidence).toBeLessThan(0.85);
    expect(ex.notes.join(" ")).toMatch(/could be USD, CAD, AUD/);
  });
  it("uses the currency learned from a vendor's confirmed invoices for a bare $", () => {
    const ex = read(CLEAN.replaceAll("USD ", "$"), [vendor({ templateCurrency: "CAD" })]);
    expect(ex.fields.currency).toMatchObject({ value: "CAD", source: "template" });
  });
  it("leaves currency empty for a bare ¥", () => {
    expect(val(CLEAN.replaceAll("USD ", "¥"), "currency")).toBeNull();
  });
  it("flags totals that don't add up", () => {
    const ex = read(CLEAN.replace("Total due USD 1,500.00", "Total due USD 1,700.00"));
    expect(ex.flags).toContain("totals_mismatch");
    expect(isConfident(ex)).toBe(false);
  });
  it("tells the reviewer about each problem once", () => {
    const ex = read(CLEAN.replace("3 November 2026", "03/04/2026").replace("Total due USD 1,500.00", "Total due USD 1,700.00"));
    expect(reviewRemarks(ex)).toHaveLength(2);
    expect(reviewRemarks({ flags: ["credit_note"], notes: [] })).toEqual(["Looks like a credit note, not an invoice."]);
  });
  it("flags several invoice numbers, currencies, and credit notes", () => {
    expect(read(`${CLEAN}\nInvoice number: NW-2026-0043`).flags).toContain("multiple_invoices");
    expect(read(`${CLEAN}\nEquivalent EUR 1,380.00`).flags).toContain("multiple_currencies");
    expect(read(CLEAN.replace("INVOICE", "CREDIT NOTE")).flags).toContain("credit_note");
  });
  it("notes 'paid' stamps without treating them as payment", () => {
    const ex = read(`${CLEAN}\nPAID IN FULL`);
    expect(ex.flags).toContain("marked_paid");
    expect(isConfident(ex)).toBe(true); // informational only
  });
  it("doesn't invent a vendor", () => {
    const ex = read(CLEAN, []);
    expect(ex.vendorId).toBeNull();
    expect(ex.fields.vendor.confidence).toBeLessThan(0.5);
    expect(weakFields(ex)).toContain("vendor");
  });
  it("returns nothing from unrelated text", () => {
    const ex = read("Dear team,\nplease find the meeting notes attached.\nThanks");
    expect(ex.fields.totalAmount.value).toBeNull();
    expect(ex.fields.invoiceNumber.value).toBeNull();
  });
});

describe("layouts", () => {
  it("reads European number formats", () => {
    const t = CLEAN.replace("Subtotal USD 1,250.00", "Subtotal 1.250,00 EUR").replace("VAT (20%) USD 250.00", "VAT (20%) 250,00 EUR").replace("Total due USD 1,500.00", "Total 1.500,00 EUR");
    const ex = read(t);
    expect(ex.fields.totalAmount.value).toBe("1500.00");
    expect(ex.fields.currency.value).toBe("EUR");
  });
  it("reads labels with the value on the next line", () => {
    const ex = read(`Northwind Cloud Inc.\nInvoice #\nNW-77\nDate of issue\n2026-11-03\nSubtotal\nUSD 90.00\nTax\nUSD 10.00\nTotal\nUSD 100.00`);
    expect(ex.fields).toMatchObject({ invoiceNumber: { value: "NW-77" }, invoiceDate: { value: "2026-11-03" }, totalAmount: { value: "100.00" }, taxAmount: { value: "10.00" } });
  });
  it("assigns dates under column headers by position", () => {
    const ex = read(`Northwind Cloud Inc.\nInvoice date Due date\n2026-11-03 2026-12-03\nTotal USD 5.00`);
    expect(ex.fields.invoiceDate.value).toBe("2026-11-03");
    expect(ex.fields.dueDate.value).toBe("2026-12-03");
  });
  it("doesn't confuse VAT numbers, percentages or the due date with amounts and invoice dates", () => {
    const ex = read(`${CLEAN}\nVAT No: GB123456789`);
    expect(ex.fields.taxAmount.value).toBe("250.00");
    expect(read("Northwind Cloud Inc.\nDue date: 2026-12-03\nTotal USD 5.00").fields.invoiceDate.value).not.toBe("2026-12-03");
  });
  it("keeps the invoice total when the amount due is lower after a deposit", () => {
    const ex = read(`${CLEAN.replace("Total due USD 1,500.00", "Total USD 1,500.00\nAmount due USD 500.00")}`);
    expect(ex.fields.totalAmount.value).toBe("1500.00");
    expect(ex.notes.join(" ")).toMatch(/differs from the invoice total/);
  });
  it("finds an unlabeled invoice number by the vendor's learned shape", () => {
    const t = CLEAN.replace("Invoice number: NW-2026-0042", "Ref NW-2026-0042");
    expect(val(t, "invoiceNumber")).toBeNull();
    expect(read(t, [vendor({ numberShapes: [numberShape("NW-2025-0001")] })]).fields.invoiceNumber).toMatchObject({ value: "NW-2026-0042", source: "template" });
  });
});

// Two-column header flattened to labels-then-values, wrapped dates, and glyphs the PDF font doesn't identify (U+FFFD).
const COLUMNS = `Invoice Northwind Cloud, Inc.
Invoice Date:
Invoice #:
Payment Terms:
Due Date:
Account Number:
Currency:
Payment Method:
Bill To Address:
Nov 3, 2026
NWC900417
Due Upon Receipt
Nov 3, 2026
7700123456
USD
Visa ******* 4242
Fabrikam Synthetic LLC
1 Example Street
Charge Description Billing Period Subtotal Taxes, Fees &
Surcharges Total
Calling plan Monthly
Nov 3, 2026 � Dec 2,
2026 $40.00 $6.00 $46.00
Subtotal $40.00
Total �Including Taxes, Fees & Surcharges) $46.00
Invoice Balance $0.00
Taxes, Fees & Surcharge Details
Calling plan Sales Tax State $40.00 $4.00
Calling plan Transit Tax City $40.00 $2.50
Calling plan Sales Tax State $�10.00 $�0.50
Total of Taxes, Fees & Surcharges $6.00
Invoice Total $46.00
Nov 3, 2026 P�1 Payment �$46.00
Invoice Balance $0.00`;

describe("label block followed by value block", () => {
  it("pairs labels and values by position and reads the rest of the layout", () => {
    const ex = read(COLUMNS);
    expect(Object.fromEntries(Object.entries(ex.fields).map(([k, f]) => [k, f.value]))).toEqual({
      vendor: "Northwind Cloud Inc.", invoiceNumber: "NWC900417", invoiceDate: "2026-11-03", dueDate: "2026-11-03",
      periodStart: "2026-11-03", periodEnd: "2026-12-02", currency: "USD", subtotal: "40.00", taxAmount: "6.00", totalAmount: "46.00",
    });
    expect(ex.flags).toEqual(["marked_paid"]); // zero balance: shown to the reviewer, never recorded as a payment
    expect(ex.notes).toEqual([]);
    expect(isConfident(ex)).toBe(true);
  });
  it("doesn't pair anything when a blank value shifts the block", () => {
    const ex = read(COLUMNS.replace("Due Upon Receipt\n", ""));
    expect(ex.fields.invoiceNumber.value).toBeNull();
    expect(ex.fields.dueDate.value).toBeNull();
    expect(isConfident(ex)).toBe(false);
  });
  it("never drops a possible minus sign", () => {
    expect(findMoney("Credit $�13.35")[0]).toMatchObject({ amount: "13.35", signUnknown: true });
    expect(findMoney("Payment �$46.00")[0]).toMatchObject({ signUnknown: true });
    expect(findMoney("Paid $46.00")[0]).toMatchObject({ signUnknown: false });
    const noTotalTax = read(COLUMNS.replace("Total of Taxes, Fees & Surcharges $6.00\n", ""));
    expect(noTotalTax.fields.taxAmount.value).toBeNull();
    expect(noTotalTax.notes.join(" ")).toMatch(/may be a minus sign/);
    const total = read(CLEAN.replace("Total due USD 1,500.00", "Total due $�1,500.00"));
    expect(total.fields.totalAmount.value).toBeNull();
    expect(total.notes.join(" ")).toMatch(/can't be read and may be a minus sign/);
  });
});

describe("when and how it was paid", () => {
  it("reads the payment line and the card, past glyphs the font doesn't identify", () => {
    expect(readPayment(COLUMNS)).toEqual({ on: "2026-11-03", card: "Visa 4242" });
    expect(readPayment("Date paid November 18, 2026\nPayment method Mastercard ending in 1111")).toEqual({ on: "2026-11-18", card: "Mastercard 1111" });
    expect(readPayment("$15.25 paid on 2026-10-20").on).toBe("2026-10-20");
  });
  it("ignores dates that aren't a payment, and leaves unclear ones empty", () => {
    for (const t of ["Payment due 3 December 2026", "Payment terms: net 30 from 3 November 2026", "Next payment 26 December 2026", "Unpaid as of 3 November 2026", CLEAN]) expect(readPayment(t).on).toBeNull();
    expect(readPayment("Paid 03/04/2026").on).toBeNull();
    expect(readPayment("Payment 3 November 2026 $10.00\nPayment 9 November 2026 $36.00").on).toBeNull();
  });
  it("never keeps more of a card number than its last four digits", () => {
    expect(readPayment("Visa 4111 1111 1111 1234").card).toBeNull();
    expect(readPayment("Visa 4111-1111-1111-1234").card).toBeNull();
    expect(readPayment("Visa 4111111111111234").card).toBeNull();
  });
});

describe("primitives", () => {
  it("parses numbers", () => {
    expect(parseNumber("1,250.00")).toBe("1250.00");
    expect(parseNumber("1.250,00")).toBe("1250.00");
    expect(parseNumber("1,250")).toBe("1250");
    expect(parseNumber("12.5")).toBe("12.5");
    expect(parseNumber("1.2345")).toBeNull();
  });
  it("finds money with codes and symbols, not dates or percentages", () => {
    expect(findMoney("USD 1,250.00").map((t) => [t.amount, t.currency])).toEqual([["1250.00", "USD"]]);
    expect(findMoney("€99,50").map((t) => [t.amount, t.currency])).toEqual([["99.50", "EUR"]]);
    expect(findMoney("VAT 20% 2026-11-03")).toEqual([]);
    expect(findMoney("A$10.00")[0]!.currency).toBe("AUD");
    expect(findMoney("-$10.00")[0]!.amount).toBe("-10.00");
  });
  it("rejects impossible dates", () => {
    expect(findDates("31 February 2026")).toEqual([]);
    expect(findDates("Nov 3rd, 2026")[0]!.iso).toBe("2026-11-03");
  });
});

describe("AI output", () => {
  const ai = (o: Partial<AiInvoiceJson>): AiInvoiceJson => ({
    vendor_name: null, invoice_number: null, invoice_date: null, due_date: null, period_start: null, period_end: null,
    currency: null, subtotal: null, tax_amount: null, total_amount: null, is_credit_note: false, multiple_invoices: false, ...o,
  });
  it("only trusts values that are printed in the document", () => {
    const ex = fromAiOutput(ai({ invoice_number: "NW-2026-0042", total_amount: "9999.00", vendor_name: "Northwind Cloud" }), CLEAN, [vendor()], "ai_light");
    expect(ex.fields.invoiceNumber.confidence).toBeGreaterThanOrEqual(0.85);
    expect(ex.fields.totalAmount.confidence).toBeLessThan(0.5);
    expect(ex.vendorId).toBe("v1");
    expect(ex.notes.join(" ")).toMatch(/not found in the document text \(Total\)/);
  });
  it("surfaces a confident disagreement instead of picking a side", () => {
    const base = read(CLEAN);
    const m = mergeExtractions(base, fromAiOutput(ai({ total_amount: "1250.00" }), CLEAN, [vendor()], "ai_light"));
    expect(m.fields.totalAmount).toMatchObject({ value: "1500.00", confidence: 0.5 });
    expect(m.notes.join(" ")).toMatch(/read “1500.00”.*read “1250.00”/);
  });
  it("fills gaps and raises confidence on agreement", () => {
    const noNumber = read(CLEAN.replace("Invoice number:", "Ref"));
    const m = mergeExtractions(noNumber, fromAiOutput(ai({ invoice_number: "NW-2026-0042", currency: "USD" }), CLEAN, [vendor()], "ai_light"));
    expect(m.fields.invoiceNumber).toMatchObject({ value: "NW-2026-0042", source: "ai_light" });
    expect(m.fields.currency.confidence).toBeGreaterThanOrEqual(0.95);
  });
  it("parses JSON wrapped in reasoning text and rejects anything else", () => {
    expect(parseModelOutput(`<think>hmm {x}</think> ${JSON.stringify(ai({ currency: "EUR" }))}`)?.currency).toBe("EUR");
    expect(parseModelOutput(ai({ total_amount: "5" }))?.total_amount).toBe("5");
    expect(parseModelOutput("I think the total is 5")).toBeNull();
    expect(parseModelOutput('{"vendor_name": ["x"]}')).toBeNull();
  });
  it("accounts neurons for Cloudflare only and clips long documents", () => {
    expect(neuronsFor("cloudflare", "@cf/qwen/qwen3-30b-a3b-fp8", 2000, 300)).toBe(19);
    expect(neuronsFor("ollama", "qwen3:8b", 2000, 300)).toBe(0);
    const long = "a".repeat(9000) + "\n" + "b".repeat(9000);
    expect(clipForModel(long).length).toBeLessThan(12_100);
    expect(clipForModel(long).endsWith("b")).toBe(true);
  });
});

describe("files", () => {
  const bytes = (...b: number[]) => Uint8Array.from(b);
  it("decides type from content, not name", () => {
    expect(sniffType(Buffer.from("%PDF-1.7\n"))).toBe("application/pdf");
    expect(sniffType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffType(Buffer.from("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffType(Buffer.from("MZ\x90\x00"))).toBeNull();
  });
  it("reads image dimensions from headers without decoding", () => {
    const png = Buffer.alloc(24); png.writeUInt32BE(60_000, 16); png.writeUInt32BE(50_000, 20);
    expect(imageDimensions(png, "image/png")).toEqual({ width: 60_000, height: 50_000 });
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x04, 0x38, 0x07, 0x80, 3, 0, 0]);
    expect(imageDimensions(jpg, "image/jpeg")).toEqual({ width: 1920, height: 1080 });
    expect(imageDimensions(Buffer.from([0xff, 0xd8, 0xff]), "image/jpeg")).toBeNull();
  });
  it("cleans display names", () => {
    expect(safeDisplayName("..\\..\\etc\\pass<wd>.pdf")).toBe("passwd.pdf");
    expect(safeDisplayName("\u0000")).toBe("document");
  });
  it("learns vendor anchors from domains and tax ids, not webmail", () => {
    expect(learnAnchors("billing@northwind.example VAT No: GB 123 4567 89 me@gmail.com", "Northwind")).toEqual(["northwind example", "gb 123 4567 89"]);
  });
});

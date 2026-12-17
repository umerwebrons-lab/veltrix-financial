import { describe, it, expect } from "vitest";
import {
  toDecimal, minorUnits, roundMoney, moneyString, parseAmount, sumMoney, formatMoney,
  computeOutstandingBalance, deriveInvoiceStatus, convertWithRate, computeBudgetUtilization,
} from "@/lib/money";

describe("decimal safety", () => {
  it("avoids float error", () => {
    expect(sumMoney(["0.1", "0.2"]).toString()).toBe("0.3");
    expect(sumMoney(Array(1000).fill("0.01")).toString()).toBe("10");
  });
  it("rejects non-finite", () => {
    expect(() => toDecimal(Number.NaN)).toThrow();
  });
});

describe("currency scale", () => {
  it("knows minor units", () => {
    expect(minorUnits("USD")).toBe(2);
    expect(minorUnits("JPY")).toBe(0);
    expect(minorUnits("KWD")).toBe(3);
  });
  it("rounds per currency", () => {
    expect(moneyString("10.005", "USD")).toBe("10.01");
    expect(moneyString("1234.5", "JPY")).toBe("1235");
    expect(moneyString("1.0005", "KWD")).toBe("1.001");
    expect(roundMoney("2.345", "USD", "half_even").toFixed(2)).toBe("2.34");
  });
  it("parses strictly", () => {
    expect(parseAmount("1,234.50", "USD")?.toString()).toBe("1234.5");
    expect(parseAmount("12.345", "USD")).toBeNull();
    expect(parseAmount("12.5", "JPY")).toBeNull();
    expect(parseAmount("-5", "USD")).toBeNull();
    expect(parseAmount("1e5", "USD")).toBeNull();
    expect(parseAmount("abc", "USD")).toBeNull();
  });
  it("formats exactly with the ISO code", () => {
    expect(formatMoney("1234567.891", "USD")).toBe("USD 1,234,567.89");
    expect(formatMoney("9007199254740993.01", "USD")).toBe("USD 9,007,199,254,740,993.01");
    expect(formatMoney("5000", "JPY")).toBe("JPY 5,000");
  });
});

describe("outstanding balance", () => {
  it("subtracts verified allocations and approved credits", () => {
    expect(computeOutstandingBalance({ total: "100.00", verifiedAllocations: ["30", "20.5"], approvedCredits: ["10"], currency: "USD" }).toFixed(2)).toBe("39.50");
  });
  it("floors at zero on overpayment", () => {
    expect(computeOutstandingBalance({ total: "100", verifiedAllocations: ["150"], approvedCredits: [], currency: "USD" }).toString()).toBe("0");
  });
  it("derives status", () => {
    expect(deriveInvoiceStatus("open", "100", toDecimal("0"))).toBe("paid");
    expect(deriveInvoiceStatus("open", "100", toDecimal("40"))).toBe("partially_paid");
    expect(deriveInvoiceStatus("partially_paid", "100", toDecimal("100"))).toBe("open");
    expect(deriveInvoiceStatus("draft", "100", toDecimal("0"))).toBe("draft");
    expect(deriveInvoiceStatus("void", "100", toDecimal("0"))).toBe("void");
  });
});

describe("fx + budgets", () => {
  it("converts with rate and target scale", () => {
    expect(convertWithRate("100", "0.9123456", "EUR").toFixed(2)).toBe("91.23");
    expect(convertWithRate("100", "151.237", "JPY").toFixed(0)).toBe("15124");
  });
  it("budget utilization", () => {
    expect(computeBudgetUtilization("250", "1000")).toBe("25.00");
    expect(computeBudgetUtilization("1", "0")).toBe("0.00");
  });
});

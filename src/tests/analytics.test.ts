import { describe, it, expect } from "vitest";
import { toCsv } from "@/lib/export";
import { computeBudgetUtilization, computeBudgetVariance } from "@/lib/money";
import Decimal from "decimal.js";

describe("toCsv", () => {
  it("returns empty string for empty array", () => {
    expect(toCsv([])).toBe("");
  });

  it("produces correct header + data row", () => {
    const result = toCsv([{ name: "Acme", amount: "100.00" }]);
    const lines = result.split("\n");
    expect(lines[0]).toBe("name,amount");
    expect(lines[1]).toBe("Acme,100.00");
  });

  it("wraps values containing commas in double-quotes", () => {
    const result = toCsv([{ label: "Software, Inc" }]);
    expect(result).toContain('"Software, Inc"');
  });

  it("escapes double-quotes inside values as double double-quotes", () => {
    const result = toCsv([{ label: 'He said "hello"' }]);
    expect(result).toContain('"He said ""hello"""');
  });

  it("renders null and undefined values as empty string", () => {
    const result = toCsv([{ a: null, b: undefined, c: "ok" }] as Record<string, unknown>[]);
    const dataRow = result.split("\n")[1]!;
    expect(dataRow).toBe(",,ok");
  });

  it("produces correct number of rows for multiple records", () => {
    const rows = [
      { x: "1" },
      { x: "2" },
      { x: "3" },
    ];
    const lines = toCsv(rows).split("\n");
    expect(lines).toHaveLength(4); // 1 header + 3 data
  });

  it("handles numeric values without wrapping in quotes", () => {
    const result = toCsv([{ amount: 42 }] as Record<string, unknown>[]);
    const dataRow = result.split("\n")[1]!;
    expect(dataRow).toBe("42");
  });
});

describe("computeBudgetUtilization", () => {
  it("returns 75.00 when spent is 75 out of 100", () => {
    expect(computeBudgetUtilization("75.00", "100.00")).toBe("75.00");
  });

  it("returns 0.00 when spent is 0", () => {
    expect(computeBudgetUtilization("0", "100.00")).toBe("0.00");
  });

  it("returns 100.00 when spent equals budget", () => {
    expect(computeBudgetUtilization("100.00", "100.00")).toBe("100.00");
  });

  it("returns 0.00 when budget is zero to avoid division by zero", () => {
    expect(computeBudgetUtilization("50.00", "0")).toBe("0.00");
  });

  it("returns over 100 when over budget", () => {
    const pct = parseFloat(computeBudgetUtilization("110.00", "100.00"));
    expect(pct).toBeGreaterThan(100);
  });
});

describe("computeBudgetVariance", () => {
  it("returns positive Decimal when under budget", () => {
    const result = computeBudgetVariance("100.00", "75.00");
    expect(result).toBeInstanceOf(Decimal);
    expect(result.isPositive()).toBe(true);
    expect(result.toFixed(2)).toBe("25.00");
  });

  it("returns negative Decimal when over budget", () => {
    const result = computeBudgetVariance("100.00", "110.00");
    expect(result.isNegative()).toBe(true);
    expect(result.toFixed(2)).toBe("-10.00");
  });

  it("returns zero Decimal when exactly on budget", () => {
    const result = computeBudgetVariance("100.00", "100.00");
    expect(result.isZero()).toBe(true);
  });
});

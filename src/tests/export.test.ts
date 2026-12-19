import { describe, expect, it } from "vitest";
import { inflateRawSync } from "node:zlib";
import { columnName, fileResponse, toCsv, toXlsx, type Sheet } from "@/lib/export";

const sheet = (rows: Sheet["rows"], columns: Sheet["columns"] = [{ header: "Name" }, { header: "Amount", type: "amount" }]): Sheet => ({ name: "Test", columns, rows });

/** Reads the archive back through its central directory, the way spreadsheet programs do. */
function unzip(buf: Buffer): Record<string, string> {
  const end = buf.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  let at = buf.readUInt32LE(end + 16);
  const out: Record<string, string> = {};
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    const size = buf.readUInt32LE(at + 20), full = buf.readUInt32LE(at + 24), nameLen = buf.readUInt16LE(at + 28), offset = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    const data = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
    const text = inflateRawSync(buf.subarray(data, data + size));
    expect(text.length).toBe(full);
    out[name] = text.toString("utf8");
    at += 46 + nameLen;
  }
  return out;
}

describe("CSV", () => {
  it("quotes what needs quoting and keeps amounts as numbers", () => {
    expect(toCsv(sheet([["Software, Inc", "-100.00"], ['He said "hi"', "5"], ["two\nlines", null]])))
      .toBe('\uFEFFName,Amount\r\n"Software, Inc",-100.00\r\n"He said ""hi""",5\r\n"two\nlines",\r\n');
  });
  it.each(["=1+1", "+cmd", "-2+3", "@SUM(A1)", "\tx", '=HYPERLINK("http://x.test","Pay")'])("never lets %j run as a formula", (evil) => {
    const line = toCsv(sheet([[evil, "1"]])).split("\r\n")[1]!;
    expect(line.replace(/^"/, "").startsWith("'")).toBe(true);
    // Also when text lands in an amount column.
    expect(toCsv(sheet([["x", evil]])).split("\r\n")[1]).toContain("'");
  });
});

describe("Excel", () => {
  const rows: Sheet["rows"] = [["=1+1 & <b>", "1234.50", "2026-12-19", "33.3"], ["bad\u0000char", "12345678901234567.89", "", null]];
  const s: Sheet = { name: "Spend: by/vendor and a very long name here", rows, columns: [{ header: "Name" }, { header: "Amount", type: "amount" }, { header: "Date", type: "date" }, { header: "Share", type: "percent" }] };
  const files = unzip(toXlsx([s, { ...s, rows: [] }]));
  const first = files["xl/worksheets/sheet1.xml"]!;

  it("writes numbers, dates and text as what they are", () => {
    expect(first).toContain('<c r="B2" s="2"><v>1234.50</v></c>');
    expect(first).toContain('<c r="C2" s="3"><v>46375</v></c>'); // 19 Dec 2026
    expect(first).toContain('<c r="D2" s="4"><v>0.3330</v></c>');
    expect(first).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1 &amp; &lt;b&gt;</t>');
    expect(first).not.toContain("<f>");
  });
  it("keeps amounts too long for Excel exact, as text, and drops characters that would break the file", () => {
    expect(first).toContain('t="inlineStr"><is><t xml:space="preserve">12345678901234567.89</t>');
    expect(first).toContain(">badchar<");
  });
  it("has every part a workbook needs, with valid sheet names", () => {
    expect(Object.keys(files).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]);
    const names = [...files["xl/workbook.xml"]!.matchAll(/sheet name="([^"]+)"/g)].map((m) => m[1]!);
    expect(names).toEqual(["Spend  by vendor and a very lon", "Spend  by vendor and a very 2"]);
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
  });
  it("sends a safe file name", () => {
    expect(fileResponse([s], 'a"b\r\nc/../d', "xlsx").headers.get("Content-Disposition")).toBe('attachment; filename="a-b-c-..-d.xlsx"');
  });
});

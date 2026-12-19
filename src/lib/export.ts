import { crc32, deflateRawSync } from "node:zlib";

/**
 * CSV and Excel files from one table description. Written here instead of adding a spreadsheet package:
 * a plain table needs very little of the format, and it keeps one more dependency away from financial data.
 */
export type CellType = "text" | "amount" | "number" | "percent" | "date";
export type Column = { header: string; type?: CellType };
export type Cell = string | number | null | undefined;
export type Sheet = { name: string; columns: Column[]; rows: Cell[][] };

const NUMBER = /^-?\d+(\.\d+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isNumeric = (t: CellType | undefined) => t === "amount" || t === "number" || t === "percent";

/** Text from invoices can start with "=" or "@", which spreadsheets would run as a formula. A leading ' makes it plain text. */
const safeText = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

function csvCell(value: Cell, type: CellType | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const s = String(value);
  const text = isNumeric(type) && NUMBER.test(s) ? s : safeText(s);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** RFC 4180, with a byte-order mark so Excel reads accents correctly. */
export function toCsv(sheet: Sheet): string {
  const lines = [sheet.columns.map((c) => csvCell(c.header, "text")), ...sheet.rows.map((r) => sheet.columns.map((c, i) => csvCell(r[i], c.type)))];
  return `\uFEFF${lines.map((l) => l.join(",")).join("\r\n")}\r\n`;
}

// ── XLSX ─────────────────────────────────────────────────────────────────────
// Characters XML 1.0 doesn't allow are dropped; a single one would make the whole file unreadable.
const xml = (s: string) => s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function columnName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Days since 1899-12-30, which is how Excel stores a date. */
const serial = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000) + 25_569;

// Indexes into cellXfs below.
const STYLE: Record<CellType | "header", number> = { text: 0, number: 0, header: 1, amount: 2, date: 3, percent: 4 };

function xlsxCell(ref: string, value: Cell, type: CellType | "header" = "text"): string {
  if (value === null || value === undefined || value === "") return "";
  const s = String(value), style = STYLE[type] ? ` s="${STYLE[type]}"` : "";
  if (type === "date" && DATE.test(s)) return `<c r="${ref}"${style}><v>${serial(s)}</v></c>`;
  // Excel keeps 15 significant digits. Anything longer stays text, so it's never silently rounded.
  if (type !== "header" && isNumeric(type) && NUMBER.test(s) && s.replace(/[-.]/g, "").replace(/^0+/, "").length <= 15) {
    return `<c r="${ref}"${style}><v>${type === "percent" ? (Number(s) / 100).toFixed(4) : s}</v></c>`;
  }
  // Inline strings are never evaluated, so a leading "=" is harmless here.
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(s.slice(0, 32_767))}</t></is></c>`;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";

function worksheet(s: Sheet): string {
  const row = (n: number, values: Cell[], type?: "header") =>
    `<row r="${n}">${s.columns.map((c, i) => xlsxCell(`${columnName(i)}${n}`, values[i], type ?? c.type)).join("")}</row>`;
  const widths = s.columns.map((c, i) => Math.min(48, Math.max(10, c.header.length + 2, ...s.rows.slice(0, 200).map((r) => String(r[i] ?? "").length + 2))));
  const corner = `${columnName(Math.max(0, s.columns.length - 1))}${s.rows.length + 1}`;
  return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    + `<sheetData>${row(1, s.columns.map((c) => c.header), "header")}${s.rows.map((r, y) => row(y + 2, r)).join("")}</sheetData>`
    + `${s.rows.length ? `<autoFilter ref="A1:${corner}"/>` : ""}</worksheet>`;
}

const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00#"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/></numFmts>`
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5">'
  + [[0, 0], [0, 1], [164, 0], [165, 0], [10, 0]].map(([fmt, font]) => `<xf numFmtId="${fmt}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>`).join("")
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** Sheet names: at most 31 characters, none of []:*?/\, and unique. */
function sheetNames(sheets: Sheet[]): string[] {
  const used = new Set<string>();
  return sheets.map((s, i) => {
    let name = s.name.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || `Sheet${i + 1}`;
    if (used.has(name.toLowerCase())) name = `${name.slice(0, 27)} ${i + 1}`;
    used.add(name.toLowerCase());
    return name;
  });
}

export function toXlsx(sheets: Sheet[]): Buffer {
  const part = (path: string, kind: string) => `<Override PartName="${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${kind}+xml"/>`;
  const rel = (id: number, type: string, target: string) => `<Relationship Id="rId${id}" Type="${REL}/${type}" Target="${target}"/>`;
  return zip([
    ["[Content_Types].xml", `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + `${part("/xl/workbook.xml", "sheet.main")}${part("/xl/styles.xml", "styles")}${sheets.map((_, i) => part(`/xl/worksheets/sheet${i + 1}.xml`, "worksheet")).join("")}</Types>`],
    ["_rels/.rels", `${HEAD}<Relationships xmlns="${PKG}/relationships">${rel(1, "officeDocument", "xl/workbook.xml")}</Relationships>`],
    ["xl/workbook.xml", `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheetNames(sheets).map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${HEAD}<Relationships xmlns="${PKG}/relationships">${sheets.map((_, i) => rel(i + 1, "worksheet", `worksheets/sheet${i + 1}.xml`)).join("")}${rel(sheets.length + 1, "styles", "styles.xml")}</Relationships>`],
    ["xl/styles.xml", STYLES],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, worksheet(s)]),
  ]);
}

/** A plain ZIP archive (deflate, no encryption). */
function zip(files: [string, string][]): Buffer {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [path, content] of files) {
    const name = Buffer.from(path), raw = Buffer.from(content), data = deflateRawSync(raw);
    const h = Buffer.alloc(26); // the fields both kinds of header share
    h.writeUInt16LE(20, 0); // version needed
    h.writeUInt16LE(0x0800, 2); // names are UTF-8
    h.writeUInt16LE(8, 4); // deflate
    h.writeUInt16LE(0x21, 8); // dated 1980-01-01, so the same data gives the same file
    h.writeUInt32LE(crc32(raw), 10);
    h.writeUInt32LE(data.length, 14);
    h.writeUInt32LE(raw.length, 18);
    h.writeUInt16LE(name.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    const entry = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), h, name, data]);
    central.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), h, tail, name]));
    local.push(entry);
    offset += entry.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

export const EXPORT_FORMATS = ["csv", "xlsx"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** CSV holds only the first sheet; Excel gets all of them. */
export function fileResponse(sheets: Sheet[], filename: string, format: ExportFormat): Response {
  const body = format === "csv" ? toCsv(sheets[0]!) : new Uint8Array(toXlsx(sheets));
  return new Response(body, {
    headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename.replace(/[^\w.-]+/g, "-")}.${format}"`,
    },
  });
}

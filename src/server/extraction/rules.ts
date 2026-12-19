/**
 * Stage-1/2 invoice reader: deterministic rules over document text (PDF text layer or OCR output).
 * Pure functions only, with no database access and no AI.
 *
 * Principle: never guess. A value is only returned when it is printed in the document; anything
 * ambiguous (e.g. 03/04/2026, a bare "$", two different totals) is left empty or marked uncertain
 * with a note that explains why, so a human decides.
 */
import { normalizeVendorName } from "@/server/domain/vendors";
import { isKnownCurrency } from "@/server/domain/common";
import { toDecimal } from "@/lib/money";

export const PIPELINE_VERSION = "2026.12-2";
/** A field at or above this confidence is pre-filled without a warning. Everything is still confirmed by a person. */
export const CONFIDENT = 0.85;

export const FIELD_NAMES = [
  "vendor", "invoiceNumber", "invoiceDate", "dueDate", "periodStart", "periodEnd",
  "currency", "subtotal", "taxAmount", "totalAmount",
] as const;
export type FieldName = (typeof FIELD_NAMES)[number];
export const REQUIRED_FIELDS: FieldName[] = ["vendor", "invoiceNumber", "invoiceDate", "totalAmount", "currency"];

export const FIELD_LABELS: Record<FieldName, string> = {
  vendor: "Vendor", invoiceNumber: "Invoice number", invoiceDate: "Invoice date", dueDate: "Due date",
  periodStart: "Period start", periodEnd: "Period end", currency: "Currency", subtotal: "Subtotal",
  taxAmount: "Tax", totalAmount: "Total",
};

export type Stage = "text" | "ocr" | "template" | "ai_light" | "ai_advanced";
export type Field = { value: string | null; confidence: number; source: Stage | null };

export type Flag =
  | "credit_note" | "multiple_invoices" | "multiple_currencies" | "not_an_invoice"
  | "totals_mismatch" | "ambiguous_date" | "marked_paid";

/** Flags that always need a person (and justify the stronger model when AI is on). */
export const BLOCKING_FLAGS: Flag[] = ["credit_note", "multiple_invoices", "multiple_currencies", "not_an_invoice", "totals_mismatch", "ambiguous_date"];

export const FLAG_LABELS: Record<Flag, string> = {
  credit_note: "Looks like a credit note, not an invoice.",
  multiple_invoices: "The document mentions more than one invoice number.",
  multiple_currencies: "More than one currency appears in the document.",
  not_an_invoice: "Looks like a quote, estimate or pro-forma, not an invoice.",
  totals_mismatch: "Subtotal plus tax doesn't equal the total.",
  ambiguous_date: "A date could be read two ways (day/month order).",
  marked_paid: "The document says it's paid. A document isn't proof of payment: record and verify the payment separately.",
};

/** What the reviewer should check, most specific wording first: a general flag is dropped when a note already explains it. */
export function reviewRemarks(ex: Pick<Extraction, "flags" | "notes">): string[] {
  const explained: Partial<Record<Flag, RegExp>> = {
    ambiguous_date: / could be \d/, totals_mismatch: /^Subtotal .*total is/, multiple_invoices: /^Found several invoice numbers/, multiple_currencies: /^Amounts appear in/,
  };
  const general = ex.flags.filter((f) => !ex.notes.some((n) => explained[f]?.test(n))).map((f) => FLAG_LABELS[f]);
  return [...new Set([...general, ...ex.notes])];
}

export type Extraction = {
  fields: Record<FieldName, Field>;
  vendorId: string | null;
  flags: Flag[];
  /** Human-readable explanations of anything uncertain, shown on the review screen. */
  notes: string[];
};

export type VendorProfile = {
  id: string;
  name: string;
  /** Normalized vendor name + aliases. */
  names: string[];
  /** Normalized strings learned from confirmed invoices. */
  anchors: string[];
  numberShapes: string[];
  templateCurrency: string | null;
  defaultCurrency: string;
};

export function emptyExtraction(): Extraction {
  const fields = Object.fromEntries(FIELD_NAMES.map((f) => [f, { value: null, confidence: 0, source: null }])) as Record<FieldName, Field>;
  return { fields, vendorId: null, flags: [], notes: [] };
}

// ─── Text helpers ────────────────────────────────────────────────────────────

/** Stands for a character the PDF prints but doesn't identify (read.ts maps NUL to it). It may be a minus sign. */
export const UNREADABLE = "\uFFFD";

const lines = (text: string) => pairLabelBlocks(joinWrappedDates(text.replace(/\r/g, "").split("\n")
  .map((l) => l.replace(/[\t \f]+/g, " ").replace(/\s{2,}/g, " ").trim())
  .filter(Boolean)));

/** Same word normalization as vendor names, without stripping legal suffixes. */
export const normalizeWords = (s: string) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();

export const numberShape = (token: string) => token.toUpperCase().replace(/[A-Z]/g, "A").replace(/[0-9]/g, "9");

const normalizeNumber = (n: string) => n.normalize("NFKC").toUpperCase().replace(/[\s\-_/.#]+/g, "");

// ─── Dates ───────────────────────────────────────────────────────────────────

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

function isoOf(y: number, m: number, d: number): string | null {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : null;
}

/** "… – Nov 25," + "2026 $18.00" → one line, so a date wrapped in a narrow column is still a date. */
function joinWrappedDates(ls: string[]): string[] {
  const endsMidDate = new RegExp(`\\b${MONTH_RE}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?$`, "i");
  const out: string[] = [];
  for (const l of ls) {
    const prev = out[out.length - 1];
    if (prev && endsMidDate.test(prev) && /^\d{4}\b/.test(l)) out[out.length - 1] = `${prev} ${l}`;
    else out.push(l);
  }
  return out;
}

const LABEL_ONLY_RE = /^[A-Za-z][A-Za-z0-9 #./&'()-]{1,40}:$/;
/** Values under these labels can span several lines, so positions after them are unknown. */
const MULTILINE_LABEL_RE = /\b(address|information|details|bill(?:ed)? to|sold to|ship to|customer|notes?|description|name)\b/i;

/** Does a value look like what its label asks for? null = the label doesn't say. */
function valueFitsLabel(label: string, value: string): boolean | null {
  if (/\bdate\b/i.test(label)) { const d = findDates(value); return d.length === 1 && d[0]!.index === 0 && d[0]!.end === value.length; }
  if (/^currency:$/i.test(label)) return isKnownCurrency(value);
  if (/^(?:tax )?invoice\s*(?:no\.?|number|#|id)\s*:$/i.test(label)) return /^[A-Z0-9][A-Z0-9\-_/.]*$/i.test(value) && /\d/.test(value) && !findDates(value).length;
  if (/\b(total|amount|subtotal)\b/i.test(label)) return findMoney(value).length === 1;
  return null;
}

/**
 * Two-column headers often come out of a PDF as all the labels, then all the values:
 *   Invoice Date: / Invoice #: / Due Date: / 3 Nov 2026 / NW-42 / 3 Dec 2026
 * Pairs them by position, but only if every checkable value fits its label. One blank value would
 * shift all the others, so a single misfit leaves the block untouched.
 */
function pairLabelBlocks(ls: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < ls.length;) {
    let n = 0;
    while (i + n < ls.length && LABEL_ONLY_RE.test(ls[i + n]!)) n++;
    const labels = ls.slice(i, i + n);
    const stop = labels.findIndex((l) => MULTILINE_LABEL_RE.test(l));
    const k = stop < 0 ? n : stop;
    const values = ls.slice(i + n, i + n + k);
    const fits = labels.slice(0, k).map((l, j) => (values[j] == null || LABEL_ONLY_RE.test(values[j]!) ? false : valueFitsLabel(l, values[j]!)));
    if (n >= 3 && k >= 2 && !fits.includes(false) && fits.filter(Boolean).length >= 2) {
      for (let j = 0; j < k; j++) out.push(`${labels[j]} ${values[j]}`);
      out.push(...labels.slice(k));
      i += n + k;
    } else if (n) { out.push(...labels); i += n; }
    else { out.push(ls[i]!); i++; }
  }
  return out;
}

export type FoundDate = { index: number; end: number; raw: string; iso: string | null; alternatives: string[] };

/** All dates on a line. Numeric dd/mm vs mm/dd that can't be told apart get iso=null and both readings. */
export function findDates(line: string): FoundDate[] {
  const out: FoundDate[] = [];
  const take = (re: RegExp, f: (m: RegExpExecArray) => Omit<FoundDate, "index" | "end" | "raw"> | null) => {
    for (const m of line.matchAll(re)) {
      const index = m.index!, end = index + m[0].length;
      if (out.some((d) => index < d.end && end > d.index)) continue;
      const r = f(m as RegExpExecArray);
      if (r) out.push({ index, end, raw: m[0], ...r });
    }
  };
  take(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g, (m) => {
    const iso = isoOf(+m[1]!, +m[2]!, +m[3]!);
    return iso ? { iso, alternatives: [] } : null;
  });
  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+${MONTH_RE}\\.?,?[\\s-]+(\\d{4})\\b`, "gi"), (m) => {
    const iso = isoOf(+m[3]!, MONTHS[m[2]!.toLowerCase().slice(0, 3)]!, +m[1]!);
    return iso ? { iso, alternatives: [] } : null;
  });
  take(new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"), (m) => {
    const iso = isoOf(+m[3]!, MONTHS[m[1]!.toLowerCase().slice(0, 3)]!, +m[2]!);
    return iso ? { iso, alternatives: [] } : null;
  });
  take(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/g, (m) => {
    const a = +m[1]!, b = +m[2]!, y = +m[3]!;
    const dmy = isoOf(y, b, a), mdy = isoOf(y, a, b);
    if (dmy && mdy && dmy !== mdy) return { iso: null, alternatives: [dmy, mdy] };
    const iso = dmy ?? mdy;
    return iso ? { iso, alternatives: [] } : null;
  });
  return out.sort((x, y) => x.index - y.index);
}

// ─── Money ───────────────────────────────────────────────────────────────────

const SYMBOLS: Record<string, string | null> = {
  "€": "EUR", "£": "GBP", "₹": "INR", "₩": "KRW", "₺": "TRY", "₪": "ILS", "₦": "NGN", "₱": "PHP", "฿": "THB",
  "US$": "USD", "A$": "AUD", "AU$": "AUD", "C$": "CAD", "CA$": "CAD", "NZ$": "NZD", "S$": "SGD", "HK$": "HKD", "R$": "BRL",
  "$": null, "¥": null, // ambiguous: USD/CAD/AUD/…, JPY/CNY
};
const DOLLAR_CURRENCIES = new Set(["USD", "CAD", "AUD", "NZD", "SGD", "HKD", "MXN"]);

export type MoneyToken = { amount: string; currency: string | null; symbol: string | null; index: number; hasDecimals: boolean; /** An unreadable character sits where a minus sign would be. */ signUnknown: boolean };

const MONEY_RE = /(?:\b([A-Z]{3})\s?)?((?<![A-Za-z0-9])[-(\uFFFD]\s?(?=[A-Z]{0,3}[$€£¥₹₩₺₪₦₱฿]))?(US\$|AU?\$|CA?\$|NZ\$|S\$|HK\$|R\$|[$€£¥₹₩₺₪₦₱฿])?\s?(-|\(|\uFFFD)?(\d{1,3}(?:[,.'  ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?![\d%])(?!\s?%)\)?(?:\s?([A-Z]{3})\b)?/g;

/** "1,250.00" / "1.250,00" / "1'250.50" / "1250" → canonical decimal string. */
export function parseNumber(raw: string): string | null {
  const s = raw.replace(/['  ]/g, "");
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (last < 0) return /^\d+$/.test(s) ? s : null;
  const decimals = s.length - last - 1;
  if (decimals === 3) {
    return /^\d{1,3}([.,]\d{3})+$/.test(s) ? s.replace(/[.,]/g, "") : null;
  }
  if (decimals < 1 || decimals > 2) return null;
  const intPart = s.slice(0, last).replace(/[.,]/g, "");
  return /^\d+$/.test(intPart) ? `${intPart}.${s.slice(last + 1)}` : null;
}

export function findMoney(line: string): MoneyToken[] {
  const out: MoneyToken[] = [];
  const dateSpans = findDates(line);
  for (const m of line.matchAll(MONEY_RE)) {
    const idx = m.index!;
    if (dateSpans.some((d) => idx < d.end && idx + m[0].length > d.index)) continue;
    const amount = parseNumber(m[5]!);
    if (!amount) continue;
    const pre = m[1] && isKnownCurrency(m[1]) ? m[1] : null;
    const post = m[6] && isKnownCurrency(m[6]) ? m[6] : null;
    const symbol = m[3] ?? null;
    const signs = `${m[2] ?? ""}${m[4] ?? ""}`;
    const negative = /[-(]/.test(signs);
    out.push({
      amount: negative ? `-${amount}` : amount,
      currency: pre ?? post ?? (symbol ? SYMBOLS[symbol] ?? null : null),
      symbol, index: idx, hasDecimals: /[.,]\d{1,2}$/.test(m[5]!),
      signUnknown: !negative && signs.includes(UNREADABLE),
    });
  }
  return out;
}

const sameAmount = (a: string, b: string) => toDecimal(a).eq(toDecimal(b));

// ─── Labeled values ──────────────────────────────────────────────────────────

/** The amount printed for a labeled line: rightmost money-looking value on the line, or the next line if it holds only an amount. */
function labeledAmount(ls: string[], i: number, labelEnd: number): MoneyToken | null {
  const pick = (toks: MoneyToken[]) => {
    const good = toks.filter((t) => t.hasDecimals || t.currency || t.symbol);
    return good.length ? good[good.length - 1]! : null;
  };
  const same = pick(findMoney(ls[i]!.slice(labelEnd)));
  if (same) return same;
  const next = ls[i + 1];
  if (next && /^[^a-z]*$/i.test(next.replace(/\b[A-Z]{3}\b/g, ""))) return pick(findMoney(next));
  return null;
}

const GRAND_RE = /\b(grand total|invoice total|total amount(?! due)|total\s*\(?\s*incl(?:uding|\.)?\s*(?:tax|vat|gst)\)?|total due|total payable|total)\b/i;
const NOT_GRAND_RE = /\b(sub-?\s?total|total\s*\(?\s*(?:excl|excluding|before|net|ex\.?)\b|total\s+(?:tax|vat|gst|discount|qty|quantity|hours|items))/i;
const TOTAL_TAX_RE = /\btotal\s+(?:of\s+)?(?:all\s+)?(?:sales\s+)?(?:tax(?:es)?|vat|gst)\b(?!\s*(?:incl|id\b|no\b|number|reg))/i;
const BALANCE_RE = /\b(?:(?:invoice|remaining|outstanding|current) balance|balance(?: due)?|amount due)\b/i;
const DUE_RE = /\b(amount due|balance due|amount payable|please pay|balance owing)\b/i;
const SUBTOTAL_RE = /\b(sub-?\s?total|net amount|net total|total\s*\(?\s*(?:excl(?:uding|\.)?|before|net of|ex\.?)\s*(?:tax|vat|gst)\)?|amount before tax)\b/i;
const TAX_RE = /\b(vat|gst|hst|pst|sales tax|tax)\b(?!\s*(?:id|no\b|number|reg|registration|#|code|exempt|invoice))/i;
const INVOICE_DATE_RE = /\b(invoice date|date of issue|issue date|issued on|date issued|billing date|invoice dated|tax point|date)\b/i;
const DUE_DATE_RE = /\b(due date|payment due|due on|due by|pay by|date due(?!\s+date))\b/i;
const PERIOD_RE = /\b(service period|billing period|subscription period|for the period|period)\b/i;
const NUMBER_LABEL_RE = /\b(?:(?:tax\s+)?invoice|inv|bill|receipt|document)\s*(?:no\b\.?|number|num\b\.?|#|id\b|ref(?:erence)?\b)\s*[:#.]?\s*|\binvoice\s*[:#]\s*/gi;

const PAID_LINE_RE = /\b(?:paid|payment)\b/i;
/** Lines that mention paying without saying it happened. */
const NOT_PAID_RE = /\b(?:due|terms?|unpaid|not (?:yet )?(?:been )?paid|to be paid|will be|next|upcoming|scheduled|instructions?|period)\b/i;
const CARD_RE = /\b(visa|master\s?card|american express|amex|discover|maestro|jcb|unionpay|diners(?: club)?)\b[^\n\d]{0,30}(\d{4})(?![\s-]?\d)/i;

/**
 * When and with which card the document says it was paid. Null when it isn't printed, can't be read one way
 * only, or several payments are listed. This is what the document claims: a person confirms it.
 */
export function readPayment(text: string): { on: string | null; card: string | null } {
  const dates = lines(text).filter((l) => PAID_LINE_RE.test(l) && !NOT_PAID_RE.test(l)).flatMap(findDates);
  const distinct = new Set(dates.map((d) => d.iso));
  const card = CARD_RE.exec(text);
  return { on: distinct.size === 1 ? dates[0]!.iso : null, card: card ? `${card[1]!.replace(/\s+/g, " ")} ${card[2]}` : null };
}

function textFlags(ls: string[], text: string): Flag[] {
  const flags: Flag[] = [];
  const head = ls.slice(0, 8).join(" ");
  if (/\b(credit note|credit memo|credit invoice)\b/i.test(text)) flags.push("credit_note");
  if (/\b(pro[\s-]?forma|quotation|quote|estimate|purchase order)\b/i.test(head) && !/\binvoice\b/i.test(head)) flags.push("not_an_invoice");
  if (/\b(paid in full|payment received|thank you for your payment|status\s*:?\s*paid)\b/i.test(text)) flags.push("marked_paid");
  return flags;
}

// ─── Main parser ─────────────────────────────────────────────────────────────

export type ParseOptions = {
  source: "text" | "ocr";
  vendors: VendorProfile[];
  /** OCR mean confidence (0–1); scales every field confidence. */
  readConfidence?: number;
};

export function parseInvoiceText(text: string, opts: ParseOptions): Extraction {
  const ex = emptyExtraction();
  const ls = lines(text);
  if (!ls.length) return ex;
  const scale = opts.source === "ocr" ? Math.min(1, (opts.readConfidence ?? 0.8) + 0.12) : 1;
  const set = (f: FieldName, value: string | null, confidence: number, source: Stage = opts.source) => {
    ex.fields[f] = { value, confidence: value == null ? 0 : Math.round(confidence * scale * 1000) / 1000, source: value == null ? null : source };
  };
  const note = (n: string) => { if (!ex.notes.includes(n)) ex.notes.push(n); };
  const flag = (f: Flag) => { if (!ex.flags.includes(f)) ex.flags.push(f); };
  textFlags(ls, text).forEach(flag);

  // Vendor ─ known names, aliases and learned anchors appearing as whole words.
  const normText = ` ${normalizeWords(text)} `;
  const hits = new Map<string, { pos: number; anchor: boolean }>();
  for (const v of opts.vendors) {
    for (const [list, anchor] of [[v.names, false], [v.anchors, true]] as const) {
      for (const n of list) {
        if (n.length < 3) continue;
        const pos = normText.indexOf(` ${n} `);
        if (pos < 0) continue;
        const prev = hits.get(v.id);
        if (!prev || pos < prev.pos || (anchor && !prev.anchor)) hits.set(v.id, { pos: Math.min(pos, prev?.pos ?? pos), anchor: anchor || !!prev?.anchor });
      }
    }
  }
  let vendor: VendorProfile | null = null;
  if (hits.size) {
    const ranked = [...hits.entries()].sort((a, b) => a[1].pos - b[1].pos);
    vendor = opts.vendors.find((v) => v.id === ranked[0]![0])!;
    ex.vendorId = vendor.id;
    if (hits.size === 1) set("vendor", vendor.name, ranked[0]![1].anchor ? 0.97 : 0.95, ranked[0]![1].anchor ? "template" : opts.source);
    else {
      set("vendor", vendor.name, 0.6);
      note(`Several known vendors are mentioned (${ranked.map(([id]) => opts.vendors.find((v) => v.id === id)!.name).join(", ")}). Check which one issued this invoice.`);
    }
  } else {
    const header = ls.slice(0, 6).find((l) => /[a-z]{3}/i.test(l) && !/\b(invoice|receipt|page|bill to|tax|date|statement)\b/i.test(l));
    if (header) {
      set("vendor", header.slice(0, 120), 0.3);
      note(`“${header.slice(0, 60)}” isn't a vendor in Veltrix yet. Pick the vendor or add it.`);
    }
  }

  // Invoice number ─ labeled, cross-checked against the vendor's learned number shapes.
  const numbers: string[] = [];
  ls.forEach((l, i) => {
    for (const m of l.matchAll(NUMBER_LABEL_RE)) {
      const rest = l.slice(m.index! + m[0].length);
      const fromLine = /^([A-Z0-9][A-Z0-9\-_/.]{0,39})/i.exec(rest)?.[1];
      const fromNext = !rest.trim() ? /^([A-Z0-9][A-Z0-9\-_/.]{0,39})\b/i.exec(ls[i + 1] ?? "")?.[1] : undefined;
      const token = (fromLine ?? fromNext ?? "").replace(/[.\-/_]+$/, "");
      if (!/\d/.test(token) || findDates(token).length) continue;
      if (!numbers.some((n) => normalizeNumber(n) === normalizeNumber(token))) numbers.push(token);
    }
  });
  const shapeHits: string[] = [];
  if (vendor?.numberShapes.length) {
    for (const raw of text.split(/[\s,;:()]+/)) {
      const t = raw.replace(/^[#.]+|[.]+$/g, "");
      if (/\d/.test(t) && !findDates(t).length && vendor.numberShapes.includes(numberShape(t)) && !shapeHits.includes(t)) shapeHits.push(t);
    }
  }
  if (numbers.length === 1) {
    const n = numbers[0]!;
    set("invoiceNumber", n, vendor?.numberShapes.includes(numberShape(n)) ? 0.97 : n.length >= 3 ? 0.93 : 0.7);
  } else if (numbers.length > 1) {
    flag("multiple_invoices");
    set("invoiceNumber", numbers[0]!, 0.5);
    note(`Found several invoice numbers: ${numbers.slice(0, 5).join(", ")}.`);
  } else if (shapeHits.length === 1) {
    set("invoiceNumber", shapeHits[0]!, 0.86, "template");
  } else if (shapeHits.length > 1) {
    note(`Couldn't tell which of ${shapeHits.slice(0, 4).join(", ")} is the invoice number.`);
  }

  // Dates ─ labeled invoice/due dates, billing period, column headers with values on the next line.
  const labeledDate = (re: RegExp, exclude?: RegExp) => {
    const found: { d: FoundDate; strong: boolean }[] = [];
    ls.forEach((l, i) => {
      const m = re.exec(l);
      if (!m || (exclude && exclude.test(l.slice(0, m.index + m[0].length)))) return;
      const strong = m[1]!.toLowerCase() !== "date";
      const after = findDates(l.slice(m.index + m[0].length));
      if (after.length) { found.push({ d: after[0]!, strong }); return; }
      const next = ls[i + 1];
      if (!next) return;
      const nextDates = findDates(next);
      if (!nextDates.length) return;
      // Column header: pick the date in the same position as this label among the header's date labels.
      const headerLabels = [...l.matchAll(new RegExp(`${INVOICE_DATE_RE.source}|${DUE_DATE_RE.source}`, "gi"))];
      const pos = headerLabels.findIndex((h) => h.index === m.index);
      const d = nextDates[pos >= 0 && pos < nextDates.length ? pos : 0];
      if (d) found.push({ d, strong });
    });
    return found;
  };
  const resolveDate = (field: FieldName, found: { d: FoundDate; strong: boolean }[]) => {
    const strong = found.filter((f) => f.strong);
    const pool = strong.length ? strong : found;
    const first = pool[0];
    if (!first) return;
    if (!first.d.iso) {
      flag("ambiguous_date");
      note(`${FIELD_LABELS[field]} “${first.d.raw}” could be ${first.d.alternatives.map(fmtIso).join(" or ")}.`);
      return;
    }
    const distinct = new Set(pool.map((f) => f.d.iso).filter(Boolean));
    if (distinct.size > 1) {
      set(field, first.d.iso, 0.6);
      note(`${FIELD_LABELS[field]}: the document shows different dates (${[...distinct].map((d) => fmtIso(d!)).join(", ")}).`);
    } else set(field, first.d.iso, first.strong ? 0.95 : 0.86);
  };
  resolveDate("invoiceDate", labeledDate(INVOICE_DATE_RE, /\b(due|paid|period|order|delivery|ship|start|end|print)\w*\s*date\b|\bdate\s+(due|paid)\b/i));
  resolveDate("dueDate", labeledDate(DUE_DATE_RE));
  if (!ex.fields.dueDate.value && /\bdue (?:on|upon) receipt\b/i.test(text)) note("Due on receipt: no separate due date is printed.");
  if (!ex.fields.invoiceDate.value && !ex.flags.includes("ambiguous_date")) {
    // Dates printed for another purpose (due, paid, period…) are never offered as the invoice date.
    const all = ls.filter((l) => !/\b(due|paid|pay by|period|expir\w*|renew\w*|deliver\w*|ship\w*)\b/i.test(l)).flatMap((l) => findDates(l))
      .filter((d) => d.iso && d.iso !== ex.fields.dueDate.value);
    const distinct = [...new Set(all.map((d) => d.iso))];
    if (distinct.length === 1) {
      set("invoiceDate", distinct[0]!, 0.6);
      note("Invoice date isn't labeled; the only date in the document was used.");
    }
  }
  // Billing period: "Period: 1 Nov 2026 – 30 Nov 2026" or a single date range used by every line.
  const ranges: [string, string][] = [];
  const labeledRanges: [string, string][] = [];
  ls.forEach((l) => {
    const ds = findDates(l);
    for (let k = 0; k + 1 < ds.length; k++) {
      const between = l.slice(ds[k]!.end, ds[k + 1]!.index);
      if (/^\s*(?:-|–|—|\uFFFD|to|through|until|thru)\s*$/i.test(between) && ds[k]!.iso && ds[k + 1]!.iso && ds[k]!.iso! <= ds[k + 1]!.iso!) {
        (PERIOD_RE.test(l) ? labeledRanges : ranges).push([ds[k]!.iso!, ds[k + 1]!.iso!]);
      }
    }
  });
  const uniq = (rs: [string, string][]) => [...new Map(rs.map((r) => [r.join(), r])).values()];
  const lr = uniq(labeledRanges), ur = uniq([...labeledRanges, ...ranges]);
  if (lr.length === 1) { set("periodStart", lr[0]![0], 0.93); set("periodEnd", lr[0]![1], 0.93); }
  else if (ur.length === 1) { set("periodStart", ur[0]![0], 0.86); set("periodEnd", ur[0]![1], 0.86); }
  else if (ur.length > 1) note(`Line items cover ${ur.length} different periods; the invoice-level period was left empty.`);

  // Amounts ─ total (vs amount due), subtotal, tax; then a consistency check.
  const grand: MoneyToken[] = [], due: MoneyToken[] = [], subs: MoneyToken[] = [], taxes: MoneyToken[] = [];
  let totalTaxLabel: MoneyToken | null = null;
  let settled = false;
  const amountAfter = (i: number, m: RegExpExecArray) => {
    const t = labeledAmount(ls, i, m.index + m[0].length);
    if (!t?.signUnknown) return t;
    note(`A character before ${t.amount} (“${m[0]}”) can't be read and may be a minus sign, so that amount was left out.`);
    return null;
  };
  ls.forEach((l, i) => {
    let m: RegExpExecArray | null;
    if ((m = BALANCE_RE.exec(l))) {
      const t = amountAfter(i, m);
      if (t && toDecimal(t.amount).isZero()) settled = true;
    }
    if ((m = TOTAL_TAX_RE.exec(l))) {
      const t = amountAfter(i, m);
      if (t) totalTaxLabel = t;
      return;
    }
    if ((m = SUBTOTAL_RE.exec(l))) {
      const t = amountAfter(i, m);
      if (t) subs.push(t);
      return;
    }
    if ((m = DUE_RE.exec(l))) {
      const t = amountAfter(i, m);
      if (t) due.push(t);
      return;
    }
    if ((m = GRAND_RE.exec(l)) && !NOT_GRAND_RE.test(l)) {
      const t = amountAfter(i, m);
      if (t) grand.push(t);
      return;
    }
    if ((m = TAX_RE.exec(l)) && !/\b(total|amount due)\b/i.test(l.slice(0, m.index))) {
      const t = labeledAmount(ls, i, m.index + m[0].length);
      if (t) taxes.push(t);
    }
  });
  const distinctAmounts = (ts: MoneyToken[]) => [...new Map(ts.map((t) => [toDecimal(t.amount).toString(), t])).values()];
  const g = distinctAmounts(grand), du = distinctAmounts(due);
  let totalToken: MoneyToken | null = null;
  if (g.length === 1) { totalToken = g[0]!; set("totalAmount", totalToken.amount, 0.93); }
  else if (g.length > 1) {
    totalToken = grand[grand.length - 1]!;
    set("totalAmount", totalToken.amount, 0.6);
    note(`Several totals are printed (${g.map((t) => t.amount).join(", ")}); the last one was used.`);
  } else if (du.length === 1) { totalToken = du[0]!; set("totalAmount", totalToken.amount, 0.9); }
  else if (du.length > 1) { totalToken = due[due.length - 1]!; set("totalAmount", totalToken.amount, 0.55); note("Several amounts due are printed."); }
  if (g.length && du.length && !du.some((d) => g.some((t) => sameAmount(t.amount, d.amount)))) {
    note(`Amount due (${du[du.length - 1]!.amount}) differs from the invoice total (${ex.fields.totalAmount.value}); earlier payments or credits may apply.`);
  }
  if (totalToken && toDecimal(totalToken.amount).lt(0)) flag("credit_note");
  if (settled && totalToken && toDecimal(totalToken.amount).gt(0)) flag("marked_paid");

  const s = distinctAmounts(subs);
  if (s.length === 1) set("subtotal", s[0]!.amount, 0.9);
  else if (s.length > 1) note(`Several subtotals are printed (${s.map((t) => t.amount).join(", ")}).`);
  const tt = totalTaxLabel as MoneyToken | null;
  if (tt) set("taxAmount", tt.amount, 0.92);
  else if (taxes.some((t) => t.signUnknown)) note("Some tax lines have a character that can't be read and may be a minus sign, so the tax was left empty.");
  else if (taxes.length === 1) set("taxAmount", taxes[0]!.amount, 0.9);
  else if (taxes.length > 1) {
    const sum = taxes.reduce((acc, t) => acc.plus(toDecimal(t.amount)), toDecimal(0));
    set("taxAmount", sum.toFixed(2), 0.75);
    note(`Tax is the sum of ${taxes.length} tax lines (${taxes.map((t) => t.amount).join(" + ")}).`);
  }
  const { subtotal, taxAmount, totalAmount } = ex.fields;
  if (subtotal.value && totalAmount.value) {
    const expect = toDecimal(subtotal.value).plus(toDecimal(taxAmount.value ?? "0"));
    if (expect.minus(toDecimal(totalAmount.value)).abs().lte(0.01)) {
      for (const f of ["subtotal", "taxAmount", "totalAmount"] as const) {
        if (ex.fields[f].value) ex.fields[f].confidence = Math.max(ex.fields[f].confidence, Math.min(0.98, 0.97 * scale));
      }
    } else if (/\b(discount|credit applied|promo|coupon)\b/i.test(text)) {
      note("Subtotal plus tax doesn't equal the total; the document mentions a discount or credit.");
    } else {
      flag("totals_mismatch");
      note(`Subtotal ${subtotal.value} + tax ${taxAmount.value ?? "0"} = ${expect.toFixed(2)}, but the total is ${totalAmount.value}.`);
    }
  }

  // Currency ─ codes and unambiguous symbols next to amounts; "$" and "¥" are never assumed.
  const allTokens = ls.flatMap((l) => findMoney(l));
  const definite = [...new Set(allTokens.map((t) => t.currency).filter((c): c is string => !!c))];
  const labeledCurrency = ls.map((l) => /\bcurrency\s*:?\s*([A-Z]{3})\b/i.exec(l)?.[1]?.toUpperCase()).find((c) => c && isKnownCurrency(c));
  if (labeledCurrency && !definite.includes(labeledCurrency)) definite.push(labeledCurrency);
  if (definite.length === 1) set("currency", definite[0]!, 0.95);
  else if (definite.length > 1) {
    flag("multiple_currencies");
    const onTotal = totalToken?.currency;
    set("currency", onTotal ?? definite[0]!, onTotal ? 0.7 : 0.5);
    note(`Amounts appear in ${definite.join(", ")}. Check the invoice currency and any conversion.`);
  } else {
    const symbols = new Set(allTokens.map((t) => t.symbol).filter(Boolean));
    const known = vendor?.templateCurrency ?? null;
    if (symbols.has("$")) {
      if (known && DOLLAR_CURRENCIES.has(known)) {
        set("currency", known, 0.88, "template");
        note(`“$” read as ${known}, the currency of this vendor's earlier invoices.`);
      } else {
        const fallback = vendor && DOLLAR_CURRENCIES.has(vendor.defaultCurrency) ? vendor.defaultCurrency : "USD";
        set("currency", fallback, 0.6);
        note(`Only “$” is printed; it could be USD, CAD, AUD or another dollar. ${fallback} was suggested.`);
      }
    } else if (symbols.has("¥")) {
      note("Only “¥” is printed; it could be JPY or CNY.");
    } else if (known) {
      set("currency", known, 0.7, "template");
      note(`No currency is printed; ${known} is this vendor's usual currency.`);
    }
  }

  return ex;
}

function fmtIso(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

// ─── Merging stages ──────────────────────────────────────────────────────────

const STAGE_LABEL: Record<Stage, string> = { text: "The PDF text", ocr: "OCR", template: "The vendor template", ai_light: "AI", ai_advanced: "AI (advanced)" };

function sameValue(f: FieldName, a: string, b: string): boolean {
  if (f === "subtotal" || f === "taxAmount" || f === "totalAmount") {
    try { return sameAmount(a, b); } catch { return false; }
  }
  if (f === "invoiceNumber") return normalizeNumber(a) === normalizeNumber(b);
  if (f === "vendor") return normalizeVendorName(a) === normalizeVendorName(b);
  return a.trim().toUpperCase() === b.trim().toUpperCase();
}

/** Combines a later stage into an earlier one. Agreement raises confidence; confident disagreement is surfaced, never silently resolved. */
export function mergeExtractions(base: Extraction, next: Extraction): Extraction {
  const out: Extraction = structuredClone(base);
  for (const f of FIELD_NAMES) {
    const a = out.fields[f], b = next.fields[f];
    if (b.value == null) continue;
    if (a.value == null) { out.fields[f] = { ...b }; continue; }
    if (sameValue(f, a.value, b.value)) {
      out.fields[f] = { ...a, confidence: Math.max(a.confidence, b.confidence, 0.9) };
    } else if (a.confidence >= CONFIDENT && b.confidence >= CONFIDENT) {
      out.fields[f] = { ...a, confidence: 0.5 };
      out.notes.push(`${FIELD_LABELS[f]}: ${STAGE_LABEL[a.source!]} read “${a.value}”, ${STAGE_LABEL[b.source!].toLowerCase()} read “${b.value}”.`);
    } else if (b.confidence > a.confidence) {
      out.fields[f] = { ...b };
    }
  }
  if (!out.vendorId && next.vendorId) out.vendorId = next.vendorId;
  else if (out.vendorId && next.vendorId && out.vendorId !== next.vendorId) {
    out.fields.vendor.confidence = Math.min(out.fields.vendor.confidence, 0.5);
    out.notes.push("The stages disagree about which vendor issued this invoice.");
  }
  for (const fl of next.flags) if (!out.flags.includes(fl)) out.flags.push(fl);
  for (const n of next.notes) if (!out.notes.includes(n)) out.notes.push(n);
  return out;
}

/** Required fields that are missing or below the confidence threshold. */
export function weakFields(ex: Extraction): FieldName[] {
  return REQUIRED_FIELDS.filter((f) => ex.fields[f].value == null || ex.fields[f].confidence < CONFIDENT || (f === "vendor" && !ex.vendorId));
}

export const missingFields = (ex: Extraction): FieldName[] => REQUIRED_FIELDS.filter((f) => ex.fields[f].value == null);
export const hasBlockingFlags = (ex: Extraction) => ex.flags.some((f) => BLOCKING_FLAGS.includes(f));
export const isConfident = (ex: Extraction) => !weakFields(ex).length && !hasBlockingFlags(ex);

// ─── AI output, grounded in the document ─────────────────────────────────────

export type AiInvoiceJson = {
  vendor_name: string | null; invoice_number: string | null; invoice_date: string | null; due_date: string | null;
  period_start: string | null; period_end: string | null; currency: string | null;
  subtotal: string | null; tax_amount: string | null; total_amount: string | null;
  is_credit_note: boolean; multiple_invoices: boolean;
};

/**
 * Converts model output into an Extraction. Every value is checked against the document text:
 * a value the document doesn't contain is kept only at low confidence (it may be hallucinated).
 */
export function fromAiOutput(out: AiInvoiceJson, text: string, vendors: VendorProfile[], stage: "ai_light" | "ai_advanced"): Extraction {
  const ex = emptyExtraction();
  const ls = lines(text);
  const textDates = new Set(ls.flatMap((l) => findDates(l)).flatMap((d) => (d.iso ? [d.iso] : d.alternatives)));
  const textAmounts = ls.flatMap((l) => findMoney(l)).map((t) => t.amount.replace(/^-/, ""));
  const textNumbers = normalizeNumber(text);
  const notGrounded: string[] = [];
  const put = (f: FieldName, value: string | null, grounded: boolean) => {
    if (value == null) return;
    ex.fields[f] = { value, confidence: grounded ? 0.9 : 0.4, source: stage };
    if (!grounded) notGrounded.push(FIELD_LABELS[f]);
  };
  const date = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && isoOf(+v.slice(0, 4), +v.slice(5, 7), +v.slice(8, 10)) ? v : null);
  const amount = (v: string | null) => {
    if (v == null) return null;
    const n = parseNumber(String(v).replace(/[^\d.,'-]/g, "").replace(/^-/, ""));
    return n;
  };

  if (out.vendor_name) {
    const n = normalizeVendorName(out.vendor_name);
    const known = vendors.find((v) => v.names.includes(n) || v.anchors.includes(normalizeWords(out.vendor_name!)));
    const inText = n.length >= 3 && ` ${normalizeWords(text)} `.includes(` ${n} `);
    if (known) { ex.vendorId = known.id; put("vendor", known.name, inText); }
    else put("vendor", out.vendor_name.slice(0, 120), false);
  }
  if (out.invoice_number) {
    const v = out.invoice_number.trim().slice(0, 60);
    put("invoiceNumber", v, normalizeNumber(v).length > 0 && textNumbers.includes(normalizeNumber(v)));
  }
  for (const [f, v] of [["invoiceDate", out.invoice_date], ["dueDate", out.due_date], ["periodStart", out.period_start], ["periodEnd", out.period_end]] as const) {
    const d = date(v);
    if (d) put(f, d, textDates.has(d));
  }
  for (const [f, v] of [["subtotal", out.subtotal], ["taxAmount", out.tax_amount], ["totalAmount", out.total_amount]] as const) {
    const a = amount(v);
    if (a) put(f, a, textAmounts.some((t) => sameAmount(t, a)));
  }
  if (out.currency) {
    const c = out.currency.trim().toUpperCase();
    if (isKnownCurrency(c)) {
      const printed = new RegExp(`\\b${c}\\b`).test(text) || ls.flatMap((l) => findMoney(l)).some((t) => t.currency === c);
      put("currency", c, printed);
    }
  }
  if (out.is_credit_note) ex.flags.push("credit_note");
  if (out.multiple_invoices) ex.flags.push("multiple_invoices");
  if (notGrounded.length) ex.notes.push(`AI suggested values not found in the document text (${notGrounded.join(", ")}); check them against the original.`);
  return ex;
}

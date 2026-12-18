import { PDFDocument, StandardFonts } from "pdf-lib";
import { renderPdfPage } from "@/server/extraction/read";

/** Synthetic one-page PDF with a text layer. */
export async function textPdf(lines: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  lines.forEach((l, i) => page.drawText(l, { x: 50, y: 780 - i * 26, size: 14, font }));
  return Buffer.from(await doc.save());
}

/** The same content as an image-only ("scanned") PDF: no text layer, so it must go through OCR. */
export async function scannedPdf(lines: string[]): Promise<Buffer> {
  const png = await renderPdfPage(await textPdf(lines), 1, 2);
  const doc = await PDFDocument.create();
  const img = await doc.embedPng(png);
  doc.addPage([595, 842]).drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
  return Buffer.from(await doc.save());
}

export const invoiceLines = (o: { number?: string | null; vendor?: string; total?: string; extra?: string[] } = {}) => [
  o.vendor ?? "Northwind Cloud, Inc.",
  "INVOICE",
  ...(o.number === null ? [] : [`Invoice number: ${o.number ?? "NW-2026-0042"}`]),
  "Invoice date: 3 November 2026",
  "Due date: 3 December 2026",
  "Questions: billing@northwind.example",
  "Subtotal USD 1,250.00",
  "VAT USD 250.00",
  `Total USD ${o.total ?? "1,500.00"}`,
  ...(o.extra ?? []),
];

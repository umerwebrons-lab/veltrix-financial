import path from "node:path";
import { createRequire } from "node:module";
import type { AcceptedType } from "@/lib/files";

/**
 * Local, free document reading: the PDF text layer (stage 1) and tesseract OCR (stage 2).
 * Nothing here leaves the server.
 */

const OCR_MAX_PAGES = 3;

async function loadPdf(bytes: Uint8Array) {
  const { getDocumentProxy } = await import("unpdf");
  // Copy: pdf.js may transfer/detach the buffer it is given.
  return getDocumentProxy(new Uint8Array(bytes));
}

// pdf.js >= 4.2.67 no longer evaluates font programs, so untrusted PDFs can't run code via fonts.
async function closePdf(pdf: unknown): Promise<void> {
  await (pdf as { destroy?: () => Promise<void> }).destroy?.();
}

export async function pdfInfo(bytes: Uint8Array): Promise<{ pages: number }> {
  const pdf = await loadPdf(bytes);
  try {
    return { pages: pdf.numPages };
  } finally {
    await closePdf(pdf);
  }
}

/** Text layer of a PDF, pages separated by form feeds. Empty for scanned documents. */
export async function pdfText(bytes: Uint8Array): Promise<{ text: string; pages: number }> {
  const { extractText } = await import("unpdf");
  const pdf = await loadPdf(bytes);
  try {
    const { text, totalPages } = await extractText(pdf, { mergePages: false });
    // pdf.js returns NUL for a glyph the font doesn't identify. Keep it visible as "unreadable": it can be a
    // minus sign, and Postgres rejects NUL in text.
    return { text: (text as string[]).join("\n\f\n").replace(/\u0000/g, "\uFFFD"), pages: totalPages };
  } finally {
    await closePdf(pdf);
  }
}

const MAX_RENDER_SIDE = 2600; // pixels; a PDF page can declare an arbitrarily large size

/** Renders one PDF page to PNG (used for OCR and for the review preview). */
export async function renderPdfPage(bytes: Uint8Array, page: number, wantedScale = 2): Promise<Buffer> {
  const { renderPageAsImage } = await import("unpdf");
  const pdf = await loadPdf(bytes);
  let scale = wantedScale;
  try {
    const vp = (await pdf.getPage(page)).getViewport({ scale: 1 });
    scale = Math.min(wantedScale, MAX_RENDER_SIDE / Math.max(vp.width, vp.height));
  } finally {
    await closePdf(pdf);
  }
  const png = await renderPageAsImage(new Uint8Array(bytes), page, {
    canvasImport: () => import("@napi-rs/canvas"),
    scale,
  });
  return Buffer.from(png);
}

function ocrLangPath(): string {
  // Bundled English model (no runtime download): @tesseract.js-data/eng.
  const require = createRequire(path.join(process.cwd(), "package.json"));
  return (require("@tesseract.js-data/eng") as { langPath: string }).langPath;
}

export type OcrResult = { text: string; confidence: number; pages: number };

/** Local OCR with tesseract.js. Confidence is tesseract's mean word confidence (0–1). */
export async function ocr(bytes: Uint8Array, type: AcceptedType): Promise<OcrResult> {
  const images: Buffer[] = [];
  if (type === "application/pdf") {
    const { pages } = await pdfInfo(bytes);
    for (let p = 1; p <= Math.min(pages, OCR_MAX_PAGES); p++) images.push(await renderPdfPage(bytes, p, 2.5));
  } else {
    images.push(Buffer.from(bytes));
  }
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, { langPath: ocrLangPath(), gzip: true, cacheMethod: "none" });
  try {
    const texts: string[] = [];
    let conf = 0;
    for (const img of images) {
      const r = await worker.recognize(img);
      texts.push(r.data.text);
      conf += r.data.confidence;
    }
    return { text: texts.join("\n\f\n"), confidence: images.length ? conf / images.length / 100 : 0, pages: images.length };
  } finally {
    await worker.terminate();
  }
}

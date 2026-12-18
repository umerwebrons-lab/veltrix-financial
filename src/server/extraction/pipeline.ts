/**
 * Invoice document pipeline, cheapest stage first (see docs/AI_STRATEGY.md):
 *   1 PDF text layer + rules + learned vendor templates   (free, local)
 *   2 OCR (tesseract.js) for scans and images              (free, local)
 *   3 light model, 4 stronger model                        (optional, free allocation only)
 *   5 human review                                         (always: nothing becomes an invoice without a person)
 */
import { and, eq, inArray, or, sql, desc, lt } from "drizzle-orm";
import { db } from "@/db";
import { documents, documentExtractions, extractionFields, vendors, vendorAliases, vendorTemplates } from "@/db/schema";
import { getStore } from "@/lib/storage";
import { log as logger } from "@/lib/logger";
import type { AcceptedType } from "@/lib/files";
import { pdfText, ocr } from "./read";
import {
  PIPELINE_VERSION, CONFIDENT, FIELD_NAMES, REQUIRED_FIELDS, parseInvoiceText, mergeExtractions, emptyExtraction,
  weakFields, missingFields, hasBlockingFlags, isConfident, normalizeWords, type Extraction, type Stage, type VendorProfile,
} from "./rules";
import { getAiProvider, getOrgAiSettings, runAiStage } from "./ai";
import { normalizeVendorName } from "@/server/domain/vendors";

export type StoredExtraction = Extraction & {
  stages: Stage[];
  /** Document text the fields were read from (kept for review and template learning, org-scoped). */
  text: string;
  ocrConfidence: number | null;
  aiNote: string | null;
};

const MAX_STORED_TEXT = 30_000;
const STALE_MINUTES = 10;

export async function loadVendorProfiles(organizationId: string): Promise<VendorProfile[]> {
  const [vs, as, ts] = await Promise.all([
    db.select({ id: vendors.id, name: vendors.name, normalizedName: vendors.normalizedName, defaultCurrency: vendors.defaultCurrency })
      .from(vendors).where(and(eq(vendors.organizationId, organizationId), eq(vendors.status, "active"))),
    db.select({ vendorId: vendorAliases.vendorId, normalizedAlias: vendorAliases.normalizedAlias }).from(vendorAliases).where(eq(vendorAliases.organizationId, organizationId)),
    db.select().from(vendorTemplates).where(eq(vendorTemplates.organizationId, organizationId)),
  ]);
  return vs.map((v) => {
    const t = ts.find((x) => x.vendorId === v.id);
    const names = new Set([v.normalizedName, normalizeWords(v.name), ...as.filter((a) => a.vendorId === v.id).map((a) => a.normalizedAlias)]);
    return {
      id: v.id, name: v.name, names: [...names].filter(Boolean), anchors: t?.anchors ?? [], numberShapes: t?.numberShapes ?? [],
      templateCurrency: t?.currencyCode ?? null, defaultCurrency: v.defaultCurrency,
    };
  });
}

const meaningful = (t: string) => (t.match(/[a-z0-9]/gi)?.length ?? 0) >= 40;

/** Claims a document for processing. Returns null if another run owns it or it's already done. */
async function claim(documentId: string, force: boolean) {
  const claimable = force
    ? inArray(documents.status, ["uploaded", "failed", "awaiting_budget", "needs_review", "extracted"])
    : inArray(documents.status, ["uploaded", "failed", "awaiting_budget"]);
  const [doc] = await db.update(documents)
    .set({ status: "processing", processingStartedAt: new Date(), failureReason: null, updatedAt: new Date() })
    .where(and(eq(documents.id, documentId), or(claimable,
      and(eq(documents.status, "processing"), lt(documents.processingStartedAt, sql`now() - make_interval(mins => ${STALE_MINUTES})`)))))
    .returning();
  return doc ?? null;
}

export type ProcessOptions = {
  /** Re-run even if a result exists for this pipeline version (e.g. after adding a vendor). */
  force?: boolean;
  /** Skip the AI stages (e.g. a reviewer asked to re-read locally only). */
  noAi?: boolean;
};

export async function processDocument(documentId: string, opts: ProcessOptions = {}): Promise<{ status: string } | null> {
  const doc = await claim(documentId, !!opts.force);
  if (!doc) return null;
  const org = doc.organizationId;
  try {
    // Cache: one result per (organization, file hash, pipeline version). Documents are unique per (org, sha256),
    // so a result is never shared with another organization.
    if (!opts.force) {
      const [cached] = await db.select().from(documentExtractions)
        .where(and(eq(documentExtractions.documentId, doc.id), eq(documentExtractions.organizationId, org), eq(documentExtractions.pipelineVersion, PIPELINE_VERSION)))
        .orderBy(desc(documentExtractions.createdAt)).limit(1);
      if (cached?.result) {
        const status = statusFor(cached.result as StoredExtraction, false);
        await db.update(documents).set({ status, processingStartedAt: null, updatedAt: new Date() }).where(eq(documents.id, doc.id));
        return { status };
      }
    }

    const bytes = await getStore().get(doc.storageKey);
    const type = doc.contentType as AcceptedType;
    const vendorProfiles = await loadVendorProfiles(org);
    const stages: Stage[] = [];
    let ex = emptyExtraction();
    let text = "";
    let pages = doc.pageCount;
    let ocrConfidence: number | null = null;

    // Stage 1 ─ PDF text layer.
    if (type === "application/pdf") {
      const r = await pdfText(bytes);
      pages = r.pages;
      if (meaningful(r.text)) {
        text = r.text;
        ex = parseInvoiceText(text, { source: "text", vendors: vendorProfiles });
        stages.push("text");
      }
    }
    // Stage 2 ─ OCR, only when there is no usable text layer (scans, photos).
    if (!text) {
      const r = await ocr(bytes, type);
      ocrConfidence = r.confidence;
      if (type !== "application/pdf") pages = 1;
      if (meaningful(r.text)) {
        text = r.text;
        ex = parseInvoiceText(text, { source: "ocr", vendors: vendorProfiles, readConfidence: r.confidence });
      } else {
        ex.notes.push("No readable text was found. Check the scan quality or enter the details by hand.");
      }
      stages.push("ocr");
    }

    // Stages 3–4 ─ optional AI, only for what the free stages couldn't settle.
    let budgetReason: string | null = null;
    let aiNote: string | null = null;
    const provider = opts.noAi ? null : getAiProvider();
    if (provider && text && (weakFields(ex).length || hasBlockingFlags(ex))) {
      const settings = await getOrgAiSettings(org);
      if (!settings.enabled) aiNote = "AI is turned off for this organization.";
      else {
        const light = await runAiStage({ provider, tier: "light", organizationId: org, documentId: doc.id, text, vendors: vendorProfiles, settings });
        if (light.status === "ok") { ex = mergeExtractions(ex, light.extraction); stages.push("ai_light"); }
        else if (light.status === "budget") budgetReason = light.reason;
        else aiNote = light.reason;
        // Escalate only for ambiguity or fields still missing, not for every low-confidence value.
        if (light.status === "ok" && settings.allowAdvancedEscalation && (hasBlockingFlags(ex) || missingFields(ex).length)) {
          const adv = await runAiStage({ provider, tier: "advanced", organizationId: org, documentId: doc.id, text, vendors: vendorProfiles, settings });
          if (adv.status === "ok") { ex = mergeExtractions(ex, adv.extraction); stages.push("ai_advanced"); }
          else if (adv.status === "budget") budgetReason = adv.reason;
          else aiNote = adv.reason;
        }
      }
    }
    if (budgetReason) aiNote = budgetReason;

    const stored: StoredExtraction = { ...ex, stages, text: text.slice(0, MAX_STORED_TEXT), ocrConfidence, aiNote };
    const status = statusFor(stored, !!budgetReason);
    const minConf = Math.min(...REQUIRED_FIELDS.map((f) => ex.fields[f].confidence));
    const finalStage = stages[stages.length - 1] ?? "text";

    await db.transaction(async (tx) => {
      const [row] = await tx.insert(documentExtractions).values({
        organizationId: org, documentId: doc.id, pipelineVersion: PIPELINE_VERSION, finalStage,
        result: stored, uncertainties: ex.notes, confidence: minConf.toFixed(4),
      }).returning({ id: documentExtractions.id });
      await tx.insert(extractionFields).values(FIELD_NAMES.map((f) => {
        const fl = ex.fields[f];
        return {
          organizationId: org, extractionId: row!.id, fieldName: f, value: fl.value, confidence: fl.confidence.toFixed(4),
          source: fl.source ?? "none",
          uncertain: fl.value == null ? REQUIRED_FIELDS.includes(f) : fl.confidence < CONFIDENT,
        };
      }));
      await tx.update(documents).set({ status, pageCount: pages, processingStartedAt: null, updatedAt: new Date() }).where(eq(documents.id, doc.id));
    });
    return { status };
  } catch (e) {
    logger.error("document.process_failed", { org_id: org, documentId: doc.id, error: (e as Error).message });
    await db.update(documents).set({
      status: "failed", processingStartedAt: null, updatedAt: new Date(),
      failureReason: "The document couldn't be read. It may be damaged or password-protected.",
    }).where(eq(documents.id, doc.id));
    return { status: "failed" };
  }
}

function statusFor(ex: StoredExtraction, budgetBlocked: boolean): "awaiting_budget" | "extracted" | "needs_review" {
  if (budgetBlocked && missingFields(ex).length) return "awaiting_budget";
  return isConfident(ex) ? "extracted" : "needs_review";
}

/** For the background worker (M4): re-run documents that waited for tomorrow's free AI allocation. */
export async function retryAwaitingBudget(limit = 20): Promise<number> {
  const rows = await db.select({ id: documents.id }).from(documents).where(eq(documents.status, "awaiting_budget")).limit(limit);
  let n = 0;
  for (const r of rows) if (await processDocument(r.id, { force: true })) n++;
  return n;
}

// ─── Template learning ───────────────────────────────────────────────────────

/** Strings that identify a vendor on its invoices: e-mail/web domains and tax registration numbers. */
export function learnAnchors(text: string, vendorName: string): string[] {
  const out = new Set<string>();
  const vendorNorm = normalizeVendorName(vendorName);
  for (const m of text.matchAll(/\b[\w.+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/gi)) {
    const domain = m[1]!.toLowerCase();
    if (!/^(gmail|outlook|hotmail|yahoo|icloud|proton|protonmail)\./.test(domain)) out.add(normalizeWords(domain));
  }
  for (const m of text.matchAll(/\b(?:vat|gst|abn|ein|tax id|tax reg(?:istration)?|gstin|tin|uen|company (?:no|number|reg))\.?\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z]{0,3}[\s-]?\d[\dA-Z\s-]{5,20}\d)\b/gi)) {
    out.add(normalizeWords(m[1]!));
  }
  out.delete(vendorNorm);
  return [...out].filter((a) => a.length >= 5).slice(0, 10);
}

"use server";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { actor, fail, ok, str, int, bool, type ActionState } from "./runtime";
import { invoiceInput } from "./invoice-input";
import { DomainError } from "@/server/domain/common";
import {
  uploadDocument, rejectDocument, reopenDocument, assertCanReprocess, createInvoiceFromDocument, attachDocumentToInvoice,
} from "@/server/domain/documents";
import { updateAiSettings } from "@/server/domain/ai-settings";
import { processDocument } from "@/server/extraction/pipeline";
import { rateLimit } from "@/lib/security/rate-limit";
import { MAX_UPLOAD_BYTES } from "@/lib/files";

/** One file per call, so a bad file never affects the others. Reading starts after the response is sent. */
export async function uploadDocumentAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    const a = await actor("document:upload");
    if (!(await rateLimit(`upload:${a.userId}`, 100, 3600))) throw new DomainError("conflict", "Too many uploads in the last hour. Try again later.");
    const file = f.get("file");
    if (!(file instanceof File)) throw new DomainError("invalid", "Choose a file to upload.");
    if (file.size > MAX_UPLOAD_BYTES) throw new DomainError("invalid", `Files can be up to ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
    const r = await uploadDocument(a, { filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    if (!r.existing) after(() => processDocument(r.id));
    return ok(r.existing ? "Already uploaded" : "Uploaded", { id: r.id, existing: r.existing });
  } catch (e) { return fail(e); }
}

export async function reprocessDocumentAction(id: string, _: ActionState, _f: FormData): Promise<ActionState> {
  try {
    const a = await actor("document:review");
    await assertCanReprocess(a, id);
    if (!(await rateLimit(`reread:${a.userId}`, 60, 3600))) throw new DomainError("conflict", "Too many re-reads in the last hour. Try again later.");
    await processDocument(id, { force: true });
  } catch (e) { return fail(e); }
  refresh();
  return ok("Document read again.");
}

export async function rejectDocumentAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await rejectDocument(await actor("document:review"), id, str(f, "reason")); } catch (e) { return fail(e); }
  refresh();
  return ok("Document rejected.");
}

export async function reopenDocumentAction(id: string, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await reopenDocument(await actor("document:review"), id); } catch (e) { return fail(e); }
  refresh();
  return ok("Document reopened.");
}

export async function createFromDocumentAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  let invoiceId: string;
  try {
    invoiceId = (await createInvoiceFromDocument(await actor("document:review"), id, invoiceInput(f))).invoiceId;
  } catch (e) {
    if (e instanceof DomainError && e.code === "duplicate" && e.details?.invoiceId) {
      return { error: e.message, at: Date.now(), data: { duplicateOf: e.details.invoiceId } };
    }
    return fail(e);
  }
  redirect(`/invoices/${invoiceId}`);
}

export async function attachDocumentAction(id: string, invoiceId: string, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await attachDocumentToInvoice(await actor("document:review"), id, invoiceId); } catch (e) { return fail(e); }
  redirect(`/invoices/${invoiceId}`);
}

export async function updateAiSettingsAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    await updateAiSettings(await actor("ai:manage"), { enabled: bool(f, "enabled"), allowAdvancedEscalation: bool(f, "allowAdvancedEscalation"), dailyNeuronLimit: int(f, "dailyNeuronLimit") });
  } catch (e) { return fail(e); }
  refresh();
  return ok("AI settings saved.");
}

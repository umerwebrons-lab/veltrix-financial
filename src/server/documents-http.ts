import "server-only";
import { NextResponse } from "next/server";
import { actor } from "@/server/actions/runtime";
import { ForbiddenError } from "@/lib/auth/guard";
import { DomainError } from "@/server/domain/common";
import { readDocumentFile } from "@/server/domain/documents";
import { isUuid } from "@/lib/security/validation";
import { log } from "@/lib/logger";

/** Authorizes, loads an organization's document and maps errors. A document of another organization is a plain 404. */
export async function withDocument(id: string, respond: (d: Awaited<ReturnType<typeof readDocumentFile>>) => Promise<Response>): Promise<Response> {
  const error = (status: number, message: string) => NextResponse.json({ error: message }, { status });
  if (!isUuid(id)) return error(404, "Not found");
  try {
    return await respond(await readDocumentFile(await actor("invoice:read"), id));
  } catch (e) {
    if (e instanceof ForbiddenError || (e instanceof DomainError && e.code === "forbidden")) return error(403, "Forbidden");
    if (e instanceof DomainError) return error(404, "Not found");
    log.error("document.read_failed", { documentId: id, error: e instanceof Error ? e.message : String(e) });
    return error(500, "The document couldn't be opened");
  }
}

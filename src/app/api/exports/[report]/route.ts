import { NextResponse, type NextRequest } from "next/server";
import { authorize, ForbiddenError } from "@/lib/auth/guard";
import { EXPORT_FORMATS, fileResponse, type ExportFormat } from "@/lib/export";
import { log } from "@/lib/logger";
import { actor } from "@/server/actions/runtime";
import { DomainError } from "@/server/domain/common";
import { exportReport, REPORTS, type ReportName } from "@/server/reports/exports";

/** GET /api/exports/<report>?format=csv|xlsx plus the same filters as the page. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ report: string }> }) {
  const error = (status: number, message: string) => NextResponse.json({ error: message }, { status });
  const { report } = await params;
  const { format = "csv", ...filters } = Object.fromEntries(req.nextUrl.searchParams) as Record<string, string>;
  try {
    const session = await authorize("report:export");
    if (!(REPORTS as readonly string[]).includes(report)) return error(404, "Not found");
    if (!(EXPORT_FORMATS as readonly string[]).includes(format)) return error(400, "Format must be csv or xlsx");
    const { sheets, filename } = await exportReport(session, await actor("report:export"), report as ReportName, filters, format);
    return fileResponse(sheets, filename, format as ExportFormat);
  } catch (e) {
    if (e instanceof ForbiddenError || (e instanceof DomainError && e.code === "forbidden")) return error(403, "Forbidden");
    if (e instanceof DomainError) return error(e.code === "conflict" ? 429 : 400, e.message);
    log.error("export.failed", { report, error: e instanceof Error ? e.message : String(e) });
    return error(500, "The export couldn't be created");
  }
}

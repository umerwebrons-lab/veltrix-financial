import { withDocument } from "@/server/documents-http";
import { renderPdfPage } from "@/server/extraction/read";

/** A page as an image. PDFs are rasterized on the server, so no PDF code runs in the browser. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDocument((await params).id, async ({ doc, bytes }) => {
    if (doc.contentType !== "application/pdf") return new Response(new Uint8Array(bytes), { headers: { "Content-Type": doc.contentType } });
    const page = Number(new URL(req.url).searchParams.get("page") ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > (doc.pageCount ?? 1)) return Response.json({ error: "Not found" }, { status: 404 });
    return new Response(new Uint8Array(await renderPdfPage(bytes, page, 2)), { headers: { "Content-Type": "image/png" } });
  });
}

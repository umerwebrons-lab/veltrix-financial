import { withDocument } from "@/server/documents-http";

/** The original file, always as a download: an uploaded file is never rendered in our origin. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDocument((await params).id, async ({ doc, bytes }) => new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": doc.contentType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `attachment; filename="document"; filename*=UTF-8''${encodeURIComponent(doc.originalFilename)}`,
    },
  }));
}

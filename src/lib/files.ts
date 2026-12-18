import { createHash } from "node:crypto";
import net from "node:net";

/** Accepted upload types. The type is decided from the file's bytes, never from its name or the browser's claim. */
export const ACCEPTED_TYPES = {
  "application/pdf": "PDF",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/webp": "WebP",
} as const;
export type AcceptedType = keyof typeof ACCEPTED_TYPES;

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_PDF_PAGES = 30;

export function sniffType(bytes: Uint8Array): AcceptedType | null {
  const b = bytes;
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "application/pdf"; // %PDF-
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

export const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Display-only filename: strips paths and control characters. Never used to build storage paths. */
export function safeDisplayName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.normalize("NFKC").replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").trim().slice(0, 200);
  return cleaned || "document";
}

export type ScanResult = { status: "clean" | "infected" | "skipped"; signature?: string };

/**
 * ClamAV hook (clamd INSTREAM over TCP). Enabled when CLAMAV_HOST is set.
 * Fails closed: if ClamAV is configured but unreachable, the upload is refused.
 */
export async function scanForMalware(bytes: Uint8Array): Promise<ScanResult> {
  const host = process.env["CLAMAV_HOST"];
  if (!host) return { status: "skipped" };
  const port = Number(process.env["CLAMAV_PORT"] ?? 3310);
  const reply = await new Promise<string>((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const chunks: Buffer[] = [];
    socket.setTimeout(30_000, () => socket.destroy(new Error("ClamAV timed out")));
    socket.on("error", reject);
    socket.on("data", (c) => chunks.push(c));
    socket.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      const CHUNK = 64 * 1024;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        const part = bytes.subarray(i, i + CHUNK);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(part.length);
        socket.write(len);
        socket.write(part);
      }
      socket.write(Buffer.alloc(4)); // zero-length chunk terminates the stream
    });
  });
  const text = reply.replace(/\0/g, "").trim();
  if (/: OK$/.test(text)) return { status: "clean" };
  const m = /: (.+) FOUND$/.exec(text);
  if (m) return { status: "infected", signature: m[1] };
  throw new Error(`Unexpected ClamAV reply: ${text.slice(0, 120)}`);
}

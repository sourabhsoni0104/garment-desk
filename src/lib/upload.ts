import { UserError } from "./input";
import type { Attachment } from "./loom";

// Uploads: allow-list checked against the file's magic bytes, not the browser-supplied type.
export const MAX_UPLOAD = 8 * 1024 * 1024;
export function sniffType(buf: Buffer): string | null {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buf.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  return null;
}

/** The form's "file" field as an attachment the AI can read, or undefined when nothing was chosen. */
export async function readUpload(form: FormData): Promise<{ attachment: Attachment; name: string } | undefined> {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return undefined;
  if (file.size > MAX_UPLOAD) throw new UserError("File must be under 8 MB.");
  const buf = Buffer.from(await file.arrayBuffer());
  const type = sniffType(buf);
  if (!type) throw new UserError("Upload a PNG, JPG, WEBP or PDF file.");
  return { attachment: { mediaType: type, base64: buf.toString("base64") }, name: file.name.replace(/[^\w.\- ]/g, "").slice(0, 80) };
}

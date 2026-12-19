import { promises as fs } from "node:fs";
import path from "node:path";
import { InvalidArgumentError } from "commander";

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".heic": "image/heic",
  ".avif": "image/avif",
};

/** Larger inputs are refused locally rather than uploaded only to be rejected. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/**
 * Turn `--image <path|url>` into what the API's `image` field takes: an
 * http(s) URL or a `data:` URI is passed through; a local file is read and
 * inlined as a base64 data URI.
 */
export async function resolveImageInput(ref: string): Promise<string> {
  const value = ref.trim();
  if (/^https?:\/\//i.test(value) || /^data:/i.test(value)) return value;

  const mime = MIME_BY_EXT[path.extname(value).toLowerCase()];
  if (!mime) {
    throw new Error(
      `--image ${ref}: not a URL, and the extension is not a known image type ` +
        `(${Object.keys(MIME_BY_EXT).join(", ")}).`,
    );
  }
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(value);
  } catch (err: any) {
    throw new Error(`--image ${ref}: ${err?.code === "ENOENT" ? "no such file" : err?.message}`);
  }
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new Error(
      `--image ${ref} is ${(bytes.length / 1024 / 1024).toFixed(1)} MB; ` +
        `the limit is ${MAX_IMAGE_BYTES / 1024 / 1024} MB. Pass a URL instead.`,
    );
  }
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

/**
 * Commander collector for a repeatable `--set key=value`. Values are read as
 * JSON when they parse (`seed=42` → 42, `generateAudio=false` → false,
 * `tags=["a"]` → array) and kept as strings otherwise (`aspectRatio=9:16`).
 */
export function collectSetting(
  raw: string,
  acc: Record<string, unknown> = {},
): Record<string, unknown> {
  const eq = raw.indexOf("=");
  if (eq <= 0) throw new InvalidArgumentError(`expected key=value, got "${raw}"`);
  const key = raw.slice(0, eq).trim();
  const text = raw.slice(eq + 1);
  let value: unknown = text;
  try {
    value = JSON.parse(text);
  } catch {
    /* plain string */
  }
  return { ...acc, [key]: value };
}

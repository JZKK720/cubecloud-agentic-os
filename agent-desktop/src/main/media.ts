/**
 * Main-process helpers for rendering and saving agent-generated media
 * (issue #299). The agent delivers files via `MEDIA:` tokens; the renderer
 * resolves authorized local bytes to data URLs and lets the user save any
 * authorized media (data URL / http(s) URL / bytes) to disk via `saveMedia`.
 */

import { randomUUID } from "crypto";
import { writeFileSync } from "fs";
import { open, rename, rm } from "fs/promises";
import { basename, dirname, extname, join } from "path";
import { BrowserWindow, dialog } from "electron";

const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

function estimatedBase64Bytes(value: string): number {
  let encodedCharacters = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const whitespace = code === 0x20 || (code >= 0x09 && code <= 0x0d);
    if (!whitespace && code !== 0x3d) encodedCharacters += 1;
  }
  return Math.floor((encodedCharacters * 3) / 4);
}

function declaredResponseBytes(response: Response): number | null {
  const value = response.headers.get("content-length")?.trim();
  if (!value || !/^\d+$/.test(value)) return null;
  const length = Number(value);
  return Number.isFinite(length) ? length : Number.POSITIVE_INFINITY;
}

async function cancelResponseBody(
  body: ReadableStream<Uint8Array> | null,
): Promise<void> {
  if (!body) return;
  try {
    await body.cancel();
  } catch {
    // Cancellation is best-effort after the source has been rejected.
  }
}

async function cancelReader(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<void> {
  try {
    await reader.cancel();
  } catch {
    // Cancellation is best-effort after the source has been rejected.
  }
}

async function streamResponseToFile(
  response: Response,
  destination: string,
): Promise<boolean> {
  const partialPath = join(
    dirname(destination),
    `.${basename(destination)}.${randomUUID()}.part`,
  );
  let completed = false;
  let file: Awaited<ReturnType<typeof open>> | null = null;
  const body = response.body;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  try {
    file = await open(partialPath, "wx", 0o600);
    if (body) {
      reader = body.getReader();
      let totalBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.byteLength > MAX_MEDIA_BYTES - totalBytes) {
          await cancelReader(reader);
          return false;
        }

        let offset = 0;
        while (offset < value.byteLength) {
          const written = await file.write(
            value,
            offset,
            value.byteLength - offset,
          );
          if (written.bytesWritten === 0) return false;
          offset += written.bytesWritten;
        }
        totalBytes += value.byteLength;
      }
    }

    await file.close();
    file = null;
    await rename(partialPath, destination);
    completed = true;
    return true;
  } catch {
    if (reader) await cancelReader(reader);
    return false;
  } finally {
    if (reader) {
      try {
        reader.releaseLock();
      } catch {
        // The reader may already have been released by the response stream.
      }
    }
    if (file) {
      try {
        await file.close();
      } catch {
        // The source failure is authoritative; close errors are immaterial.
      }
    }
    if (!completed) {
      await rm(partialPath, { force: true }).catch(() => {});
    }
  }
}

export function mediaDataUrlFromBuffer(
  buffer: Buffer,
  extension: string,
): string | null {
  const normalized = extension.startsWith(".")
    ? extension.toLowerCase()
    : extname(extension).toLowerCase();
  const mime = MIME_BY_EXT[normalized];
  if (!mime || buffer.byteLength > MAX_MEDIA_BYTES) return null;
  return `data:${mime};base64,${buffer.toString("base64")}`;
}

/**
 * Prompt the user for a destination and write `src` there. `src` may be a
 * bounded `data:` URL, an http(s) URL, or bounded bytes already read through
 * an authorized file handle. Raw local paths are rejected. Returns true on
 * success, false when canceled, oversized, or on any error.
 */
export async function saveMedia(
  src: string | Buffer,
  suggestedName: string,
  win: BrowserWindow | null,
): Promise<boolean> {
  try {
    const result = win
      ? await dialog.showSaveDialog(win, { defaultPath: suggestedName })
      : await dialog.showSaveDialog({ defaultPath: suggestedName });
    if (result.canceled || !result.filePath) return false;
    const dest = result.filePath;

    if (Buffer.isBuffer(src)) {
      if (src.byteLength > MAX_MEDIA_BYTES) return false;
      writeFileSync(dest, src);
      return true;
    }

    if (src.startsWith("data:")) {
      const comma = src.indexOf(",");
      if (comma === -1) return false;
      const encoded = src.slice(comma + 1);
      if (estimatedBase64Bytes(encoded) > MAX_MEDIA_BYTES) return false;
      const bytes = Buffer.from(encoded, "base64");
      if (bytes.byteLength > MAX_MEDIA_BYTES) return false;
      writeFileSync(dest, bytes);
      return true;
    }

    if (/^https?:\/\//i.test(src)) {
      const response = await fetch(src);
      if (!response.ok) {
        await cancelResponseBody(response.body);
        return false;
      }
      const declaredBytes = declaredResponseBytes(response);
      if (declaredBytes !== null && declaredBytes > MAX_MEDIA_BYTES) {
        await cancelResponseBody(response.body);
        return false;
      }
      return streamResponseToFile(response, dest);
    }

    return false;
  } catch {
    return false;
  }
}

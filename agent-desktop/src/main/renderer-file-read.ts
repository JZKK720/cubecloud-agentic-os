import { chmod, mkdtemp, open, realpath, readdir, rm, stat } from "fs/promises";
import type { Stats } from "fs";
import type { FileHandle } from "fs/promises";
import { tmpdir } from "os";
import { extname, join } from "path";
import {
  canReadRendererPath,
  isSensitiveRendererReadPath,
} from "./renderer-file-read-policy";

export interface RendererFileReadOptions {
  allowedRoots: readonly string[];
  deniedPaths?: readonly string[];
}

export interface RendererDirectoryEntry {
  name: string;
  isDirectory: boolean;
}

export interface RendererTextFile {
  content: string;
  truncated: boolean;
}

export interface RendererBinaryFile {
  buffer: Buffer;
  resolvedPath: string;
  extension: string;
}

export interface RendererFileConversionStage {
  path: string;
  cleanup: () => Promise<void>;
}

export const RENDERER_TEXT_DEFAULT_MAX_BYTES = 100 * 1024;
export const RENDERER_TEXT_ABSOLUTE_MAX_BYTES = 1024 * 1024;
export const RENDERER_MEDIA_MAX_BYTES = 25 * 1024 * 1024;
export const RENDERER_CONVERSION_MAX_BYTES = 64 * 1024 * 1024;
export const RENDERER_LOCAL_SAVE_MAX_BYTES = 25 * 1024 * 1024;

interface BoundedFileRead {
  buffer: Buffer;
  truncated: boolean;
}

export async function resolveRendererFilePath(
  requestedPath: unknown,
  options: RendererFileReadOptions,
): Promise<string | null> {
  if (typeof requestedPath !== "string" || !requestedPath) return null;
  try {
    const resolvedPath = await realpath(requestedPath);
    return canReadRendererPath({
      requestedPath,
      resolvedPath,
      allowedRoots: options.allowedRoots,
      deniedPaths: options.deniedPaths,
    })
      ? resolvedPath
      : null;
  } catch {
    return null;
  }
}

interface AuthorizedFileHandle {
  handle: FileHandle;
  info: Stats;
  resolvedPath: string;
}

function sameFile(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

async function openAuthorizedRendererFile(
  requestedPath: unknown,
  options: RendererFileReadOptions,
): Promise<AuthorizedFileHandle | null> {
  const resolvedPath = await resolveRendererFilePath(requestedPath, options);
  if (!resolvedPath) return null;

  let handle: FileHandle | null = null;
  try {
    handle = await open(resolvedPath, "r");
    const info = await handle.stat();
    if (!info.isFile()) {
      await handle.close();
      return null;
    }

    const verifiedPath = await resolveRendererFilePath(resolvedPath, options);
    if (!verifiedPath || verifiedPath !== resolvedPath) {
      await handle.close();
      return null;
    }

    const pathInfo = await stat(verifiedPath);
    if (!pathInfo.isFile() || !sameFile(info, pathInfo)) {
      await handle.close();
      return null;
    }
    return { handle, info, resolvedPath: verifiedPath };
  } catch {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // The read is already being rejected; a close error is immaterial.
      }
    }
    return null;
  }
}

function positiveByteLimit(maxBytes: unknown, fallback: number): number {
  if (
    typeof maxBytes !== "number" ||
    !Number.isFinite(maxBytes) ||
    maxBytes <= 0
  ) {
    return fallback;
  }
  const limit = Math.floor(maxBytes);
  return limit > 0 ? limit : fallback;
}

function textByteLimit(maxBytes: unknown): number {
  return Math.min(
    positiveByteLimit(maxBytes, RENDERER_TEXT_DEFAULT_MAX_BYTES),
    RENDERER_TEXT_ABSOLUTE_MAX_BYTES,
  );
}

async function readOpenedRendererFile(
  opened: AuthorizedFileHandle,
  maxBytes: number,
): Promise<BoundedFileRead> {
  const maximumReadBytes = maxBytes + 1;
  let buffer = Buffer.allocUnsafe(
    Math.max(1, Math.min(opened.info.size + 1, maximumReadBytes)),
  );
  let bytesRead = 0;

  while (bytesRead < maximumReadBytes) {
    if (
      bytesRead === buffer.byteLength &&
      buffer.byteLength < maximumReadBytes
    ) {
      const nextLength = Math.min(
        maximumReadBytes,
        Math.max(bytesRead + 1, buffer.byteLength * 2),
      );
      const expanded = Buffer.allocUnsafe(nextLength);
      buffer.copy(expanded, 0, 0, bytesRead);
      buffer = expanded;
    }

    const result = await opened.handle.read(
      buffer,
      bytesRead,
      buffer.byteLength - bytesRead,
      bytesRead,
    );
    if (result.bytesRead === 0) break;
    bytesRead += result.bytesRead;
  }

  const finalInfo = await opened.handle.stat();
  return {
    buffer: buffer.subarray(0, bytesRead),
    truncated:
      opened.info.size > maxBytes ||
      finalInfo.size > maxBytes ||
      bytesRead > maxBytes,
  };
}

/** Explicit operator authorization: the native folder picker grants one root. */
export async function authorizeRendererFileReadRoot(
  requestedPath: string,
): Promise<string | null> {
  try {
    const resolvedPath = await realpath(requestedPath);
    const info = await stat(resolvedPath);
    if (!info.isDirectory() || isSensitiveRendererReadPath(resolvedPath)) {
      return null;
    }
    return resolvedPath;
  } catch {
    return null;
  }
}

export async function readRendererDirectory(
  requestedPath: unknown,
  options: RendererFileReadOptions,
): Promise<RendererDirectoryEntry[] | null> {
  const resolvedPath = await resolveRendererFilePath(requestedPath, options);
  if (!resolvedPath) return null;

  try {
    const info = await stat(resolvedPath);
    if (!info.isDirectory()) return null;
    const entries = await readdir(resolvedPath, { withFileTypes: true });
    const safeEntries = (
      await Promise.all(
        entries.map(async (entry): Promise<RendererDirectoryEntry | null> => {
          const childPath = join(resolvedPath, entry.name);
          const childResolved = await resolveRendererFilePath(
            childPath,
            options,
          );
          if (!childResolved) return null;
          try {
            const childInfo = await stat(childResolved);
            if (!childInfo.isDirectory() && !childInfo.isFile()) return null;
            return {
              name: entry.name,
              isDirectory: childInfo.isDirectory(),
            };
          } catch {
            return null;
          }
        }),
      )
    ).filter((entry): entry is RendererDirectoryEntry => entry !== null);

    return safeEntries.sort((a, b) =>
      a.isDirectory === b.isDirectory
        ? a.name.localeCompare(b.name)
        : a.isDirectory
          ? -1
          : 1,
    );
  } catch {
    return null;
  }
}

export async function rendererFileExists(
  requestedPath: unknown,
  options: RendererFileReadOptions,
): Promise<boolean> {
  const opened = await openAuthorizedRendererFile(requestedPath, options);
  if (!opened) return false;
  try {
    return opened.info.isFile();
  } finally {
    await opened.handle.close();
  }
}

export async function readRendererFileBinary(
  requestedPath: unknown,
  options: RendererFileReadOptions,
  maxBytes: number = RENDERER_MEDIA_MAX_BYTES,
): Promise<RendererBinaryFile | null> {
  const opened = await openAuthorizedRendererFile(requestedPath, options);
  if (!opened) return null;

  try {
    const limit = positiveByteLimit(maxBytes, RENDERER_MEDIA_MAX_BYTES);
    if (opened.info.size > limit) return null;
    const file = await readOpenedRendererFile(opened, limit);
    if (file.truncated) return null;
    return {
      buffer: file.buffer,
      resolvedPath: opened.resolvedPath,
      extension: extname(
        typeof requestedPath === "string" ? requestedPath : opened.resolvedPath,
      ),
    };
  } catch {
    return null;
  } finally {
    await opened.handle.close();
  }
}

export async function readRendererFileBytes(
  requestedPath: unknown,
  options: RendererFileReadOptions,
  maxBytes: number = RENDERER_MEDIA_MAX_BYTES,
): Promise<Buffer | null> {
  return (
    (await readRendererFileBinary(requestedPath, options, maxBytes))?.buffer ??
    null
  );
}

export async function stageRendererFileForConversion(
  requestedPath: unknown,
  options: RendererFileReadOptions,
  maxBytes: number = RENDERER_CONVERSION_MAX_BYTES,
): Promise<RendererFileConversionStage | null> {
  const source = await readRendererFileBinary(requestedPath, options, maxBytes);
  if (!source) return null;

  let directory: string | null = null;
  try {
    directory = await mkdtemp(join(tmpdir(), "cubecloud-renderer-file-"));
    await chmod(directory, 0o700);
    const stagedPath = join(directory, `source${source.extension}`);
    const staged = await open(stagedPath, "wx", 0o600);
    try {
      await staged.writeFile(source.buffer);
      await chmod(stagedPath, 0o600);
    } finally {
      await staged.close();
    }

    const stagedInfo = await stat(stagedPath);
    const verification = await open(stagedPath, "r");
    let stagedBytes: Buffer;
    try {
      stagedBytes = await verification.readFile();
    } finally {
      await verification.close();
    }
    if (
      !stagedInfo.isFile() ||
      stagedInfo.size !== source.buffer.byteLength ||
      !stagedBytes.equals(source.buffer)
    ) {
      await rm(directory, { recursive: true, force: true });
      return null;
    }

    let cleaned = false;
    return {
      path: stagedPath,
      cleanup: async () => {
        if (cleaned) return;
        cleaned = true;
        await rm(directory!, { recursive: true, force: true }).catch(() => {});
      },
    };
  } catch {
    if (directory) {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
    return null;
  }
}

export async function readRendererTextFile(
  requestedPath: unknown,
  maxBytes: unknown,
  options: RendererFileReadOptions,
): Promise<RendererTextFile | null> {
  const opened = await openAuthorizedRendererFile(requestedPath, options);
  if (!opened) return null;

  try {
    const limit = textByteLimit(maxBytes);
    const file = await readOpenedRendererFile(opened, limit);
    return {
      content: file.buffer.subarray(0, limit).toString("utf-8"),
      truncated: file.truncated,
    };
  } catch {
    return null;
  } finally {
    await opened.handle.close();
  }
}

const IMAGE_MIME_TYPES: Readonly<Record<string, string>> = {
  bmp: "image/bmp",
  gif: "image/gif",
  ico: "image/x-icon",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  svg: "image/svg+xml",
  webp: "image/webp",
};

export async function readRendererImageFile(
  requestedPath: unknown,
  options: RendererFileReadOptions,
  maxBytes: number = RENDERER_MEDIA_MAX_BYTES,
): Promise<string | null> {
  const file = await readRendererFileBinary(requestedPath, options, maxBytes);
  if (!file) return null;
  const extension = file.extension.toLowerCase().slice(1);
  const mimeType = IMAGE_MIME_TYPES[extension];
  return mimeType
    ? `data:${mimeType};base64,${file.buffer.toString("base64")}`
    : null;
}

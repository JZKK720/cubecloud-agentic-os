import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const showSaveDialogMock = vi.fn();

vi.mock("electron", () => ({
  BrowserWindow: class {},
  dialog: {
    showSaveDialog: (...args: unknown[]) => showSaveDialogMock(...args),
  },
}));

import { mediaDataUrlFromBuffer, saveMedia } from "../src/main/media";

const scratchDirs: string[] = [];
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

function mockStreamingResponse(
  chunks: Uint8Array[],
  contentLength?: number,
): {
  response: Response;
  arrayBuffer: ReturnType<typeof vi.fn>;
  bodyCancel: ReturnType<typeof vi.fn>;
  read: ReturnType<typeof vi.fn>;
  readerCancel: ReturnType<typeof vi.fn>;
} {
  let chunkIndex = 0;
  const bodyCancel = vi.fn(async () => {});
  const readerCancel = vi.fn(async () => {});
  const releaseLock = vi.fn();
  const read = vi.fn(async () => {
    if (chunkIndex >= chunks.length) {
      return { done: true as const, value: undefined };
    }
    return { done: false as const, value: chunks[chunkIndex++]! };
  });
  const reader = { read, cancel: readerCancel, releaseLock };
  const arrayBuffer = vi.fn(async () => {
    const byteLength = chunks.reduce(
      (total, chunk) => total + chunk.byteLength,
      0,
    );
    const combined = new Uint8Array(byteLength);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return combined.buffer;
  });
  const headers = new Headers();
  if (contentLength !== undefined) {
    headers.set("content-length", String(contentLength));
  }

  return {
    response: {
      ok: true,
      headers,
      body: {
        cancel: bodyCancel,
        getReader: vi.fn(() => reader),
      },
      arrayBuffer,
    } as unknown as Response,
    arrayBuffer,
    bodyCancel,
    read,
    readerCancel,
  };
}

function scratchRoot(): string {
  const root = mkdtempSync(join(__dirname, ".media-save-"));
  scratchDirs.push(root);
  return root;
}

beforeEach(() => {
  showSaveDialogMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of scratchDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
  vi.unstubAllGlobals();
});

describe("media save authorization boundary", () => {
  it("writes authorized bytes after the save dialog approves", async () => {
    const root = scratchRoot();
    const destination = join(root, "saved.png");
    const bytes = Buffer.from([1, 2, 3, 4]);
    showSaveDialogMock.mockResolvedValue({
      canceled: false,
      filePath: destination,
    });

    await expect(saveMedia(bytes, "saved.png", null)).resolves.toBe(true);
    expect(readFileSync(destination)).toEqual(bytes);
  });

  it("rejects raw local paths instead of copying renderer input", async () => {
    const root = scratchRoot();
    const source = join(root, "workspace-credentials.json");
    const destination = join(root, "copy.json");
    writeFileSync(source, '{"accessToken":"secret"}', "utf-8");
    showSaveDialogMock.mockResolvedValue({
      canceled: false,
      filePath: destination,
    });

    await expect(saveMedia(source, "copy.json", null)).resolves.toBe(false);
    expect(existsSync(destination)).toBe(false);
  });

  it("preserves data URL saves", async () => {
    const root = scratchRoot();
    const destination = join(root, "saved.txt");
    showSaveDialogMock.mockResolvedValue({
      canceled: false,
      filePath: destination,
    });

    await expect(
      saveMedia("data:text/plain;base64,aGVsbG8=", "saved.txt", null),
    ).resolves.toBe(true);
    expect(readFileSync(destination, "utf-8")).toBe("hello");
  });

  it("rejects oversized base64 data URLs before decoding", async () => {
    const root = scratchRoot();
    const destination = join(root, "oversized.txt");
    const encoded = "A".repeat(4 * Math.ceil((MAX_MEDIA_BYTES + 1) / 3));
    const fromSpy = vi.spyOn(Buffer, "from");
    showSaveDialogMock.mockResolvedValue({
      canceled: false,
      filePath: destination,
    });

    const result = await saveMedia(
      `data:application/octet-stream;base64,${encoded}`,
      "oversized.txt",
      null,
    );

    expect(fromSpy).not.toHaveBeenCalledWith(encoded, "base64");
    expect(result).toBe(false);
    expect(existsSync(destination)).toBe(false);
  });

  it("rejects HTTP bodies whose declared length exceeds the cap", async () => {
    const root = scratchRoot();
    const destination = join(root, "declared-oversized.bin");
    const streamed = mockStreamingResponse(
      [new Uint8Array([1])],
      MAX_MEDIA_BYTES + 1,
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(streamed.response));
    showSaveDialogMock.mockResolvedValue({
      canceled: false,
      filePath: destination,
    });

    await expect(
      saveMedia(
        "https://example.test/declared-oversized.bin",
        "declared-oversized.bin",
        null,
      ),
    ).resolves.toBe(false);
    expect(streamed.bodyCancel).toHaveBeenCalledOnce();
    expect(streamed.arrayBuffer).not.toHaveBeenCalled();
    expect(existsSync(destination)).toBe(false);
  });

  it("cancels and rejects undeclared HTTP bodies that stream over the cap", async () => {
    const root = scratchRoot();
    const destination = join(root, "streamed-oversized.bin");
    const chunk = new Uint8Array(1024 * 1024);
    const streamed = mockStreamingResponse([
      ...Array.from({ length: 25 }, () => chunk),
      new Uint8Array([1]),
    ]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(streamed.response));
    showSaveDialogMock.mockResolvedValue({
      canceled: false,
      filePath: destination,
    });

    await expect(
      saveMedia(
        "https://example.test/streamed-oversized.bin",
        "streamed-oversized.bin",
        null,
      ),
    ).resolves.toBe(false);
    expect(streamed.readerCancel).toHaveBeenCalledOnce();
    expect(streamed.read).toHaveBeenCalledTimes(26);
    expect(streamed.arrayBuffer).not.toHaveBeenCalled();
    expect(existsSync(destination)).toBe(false);
  });

  it("accepts an HTTP body exactly at the cap", async () => {
    const root = scratchRoot();
    const destination = join(root, "boundary.bin");
    const chunk = new Uint8Array(1024 * 1024);
    const streamed = mockStreamingResponse(
      Array.from({ length: 25 }, () => chunk),
      MAX_MEDIA_BYTES,
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(streamed.response));
    showSaveDialogMock.mockResolvedValue({
      canceled: false,
      filePath: destination,
    });

    await expect(
      saveMedia("https://example.test/boundary.bin", "boundary.bin", null),
    ).resolves.toBe(true);
    expect(streamed.readerCancel).not.toHaveBeenCalled();
    expect(statSync(destination).size).toBe(MAX_MEDIA_BYTES);
  });

  it("rejects oversized canonicalized local file bytes before copy", async () => {
    const root = scratchRoot();
    const destination = join(root, "large-copy.png");
    showSaveDialogMock.mockResolvedValue({
      canceled: false,
      filePath: destination,
    });

    await expect(
      saveMedia(Buffer.alloc(MAX_MEDIA_BYTES + 1), "large-copy.png", null),
    ).resolves.toBe(false);
    expect(existsSync(destination)).toBe(false);
  });

  it("converts only bounded, recognized image bytes", () => {
    expect(mediaDataUrlFromBuffer(Buffer.from("pixel"), ".png")).toBe(
      "data:image/png;base64,cGl4ZWw=",
    );
    expect(mediaDataUrlFromBuffer(Buffer.from("secret"), ".json")).toBeNull();
    expect(
      mediaDataUrlFromBuffer(Buffer.alloc(25 * 1024 * 1024 + 1), ".png"),
    ).toBeNull();
  });
});

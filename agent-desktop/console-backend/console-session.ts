import type { ServerResponse } from "http";

export const CONSOLE_SESSION_HEADER = "x-console-session";
export const CONSOLE_CLIENT_ID_HEADER = "x-console-client-id";
export const CONSOLE_SESSION_STORAGE_KEY = "cubecloud.console.session.v1";
export const CONSOLE_SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;
export const CONSOLE_LEGACY_COOKIE_DELETION =
  "console_token=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/";

const CONSOLE_CLIENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CONSOLE_CHAT_EVENT_CHANNELS = new Set([
  "chat-chunk",
  "chat-reasoning-chunk",
  "chat-done",
  "chat-error",
  "chat-tool-progress",
  "chat-usage",
]);

export interface ConsoleCapabilityContext {
  readonly clientId: string;
}

export interface ConsolePushSink {
  readonly clientId: string;
  readonly response: ServerResponse;
}

export type ConsolePushSinks = Map<string, Set<ConsolePushSink>>;

export interface ConsoleSessionBootstrapResponse {
  sessionToken: string;
  expiresAt: number;
}

export const CUBECLOUD_BINARY_MARKER = "__cubecloud_binary";

export interface CubecloudBinaryTag {
  [CUBECLOUD_BINARY_MARKER]: true;
  base64: string;
}

const CANONICAL_BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const MAX_BINARY_CODEC_DEPTH = 512;

function binaryTag(value: Uint8Array): CubecloudBinaryTag {
  return {
    [CUBECLOUD_BINARY_MARKER]: true,
    base64: Buffer.from(value).toString("base64"),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function transformConsoleBinary(
  value: unknown,
  direction: "encode" | "decode",
  ancestors: Set<object>,
  depth: number,
): unknown {
  if (depth > MAX_BINARY_CODEC_DEPTH) {
    throw new TypeError("console binary payload is nested too deeply");
  }
  if (
    direction === "encode" &&
    (Buffer.isBuffer(value) || value instanceof Uint8Array)
  ) {
    return binaryTag(value);
  }
  if (direction === "encode" && value instanceof ArrayBuffer) {
    return binaryTag(new Uint8Array(value));
  }
  if (value === null || typeof value !== "object") return value;
  if (direction === "encode") {
    const toJson = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJson === "function") {
      const json = toJson.call(value);
      if (json !== value) {
        return transformConsoleBinary(json, direction, ancestors, depth + 1);
      }
    }
  }

  if (direction === "decode" && isRecord(value)) {
    const marker = value[CUBECLOUD_BINARY_MARKER];
    if (marker === true) {
      const keys = Object.keys(value);
      const base64 = value.base64;
      if (
        keys.length !== 2 ||
        !Object.prototype.hasOwnProperty.call(
          value,
          CUBECLOUD_BINARY_MARKER,
        ) ||
        !Object.prototype.hasOwnProperty.call(value, "base64") ||
        typeof base64 !== "string" ||
        !CANONICAL_BASE64.test(base64)
      ) {
        throw new TypeError("invalid Cubecloud binary tag or base64 payload");
      }
      const decoded = Buffer.from(base64, "base64");
      if (decoded.toString("base64") !== base64) {
        throw new TypeError("invalid non-canonical Cubecloud base64 payload");
      }
      return decoded;
    }
  }

  if (!Array.isArray(value) && !isRecord(value)) {
    return value;
  }
  if (ancestors.has(value)) {
    throw new TypeError("circular console binary payload");
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry) =>
        transformConsoleBinary(entry, direction, ancestors, depth + 1),
      );
    }
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        transformConsoleBinary(entry, direction, ancestors, depth + 1),
      ]),
    );
  } finally {
    ancestors.delete(value);
  }
}

/** Convert server-owned binary values into the browser wire representation. */
export function encodeConsoleBinary(value: unknown): unknown {
  return transformConsoleBinary(value, "encode", new Set<object>(), 0);
}

/** Restore tagged browser wire values to server-owned Buffers. */
export function decodeConsoleBinary(value: unknown): unknown {
  return transformConsoleBinary(value, "decode", new Set<object>(), 0);
}

export function stringifyConsoleJson(value: unknown): string {
  const json = JSON.stringify(encodeConsoleBinary(value));
  if (json === undefined) {
    throw new TypeError("console value is not JSON serializable");
  }
  return json;
}

export function parseConsoleJson(raw: string): unknown {
  return decodeConsoleBinary(JSON.parse(raw));
}

export function isValidConsoleClientId(value: unknown): value is string {
  return typeof value === "string" && CONSOLE_CLIENT_ID_PATTERN.test(value);
}

export function isConsoleChatEventChannel(channel: string): boolean {
  return CONSOLE_CHAT_EVENT_CHANNELS.has(channel);
}

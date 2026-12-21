// console-backend C1 — browser shell: static SPA serving + hermesAPI
// shim download.
//
// The doctrine's kernel/shell split (§3): same kernel, many shells.
// The Electron renderer's sources are built by the existing Vite
// pipeline (electron-vite build → out/renderer); this module serves
// that build at / and hands the renderer its transport shim, so the
// EXACT same 27 screens run in a browser instead of an Electron
// window. The shim is generated from the route registry, so it can
// never drift from the kernel's capabilities (parity enforced in
// both directions).

import { createReadStream, existsSync, readFileSync, statSync } from "fs";
import { extname, join, normalize } from "path";
import {
  CONSOLE_CLIENT_ID_HEADER,
  CONSOLE_LEGACY_COOKIE_DELETION,
  CONSOLE_SESSION_HEADER,
  CONSOLE_SESSION_STORAGE_KEY,
} from "./console-session.ts";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
};

/** Standalone operator sign-in page. No renderer bundle or auth token is
 * included here; the token enters only through the user's password field. */
export function renderConsoleLoginHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <meta name="robots" content="noindex, nofollow">
    <title>Cubecloud Console sign in</title>
    <style>
      /* Mirrors src/renderer/src/assets/cubecloud-theme.css (the Foundry
         design system). Keep these in sync when brand tokens move. */
      :root {
        color-scheme: light dark;
        font-family: "Fira Sans", "Aptos", "Segoe UI", sans-serif;
        --page: light-dark(#f4f5f7, #14171d);          /* background-body */
        --panel: light-dark(#ffffff, #1b1f27);         /* background-card */
        --text: light-dark(#0f1722, #e8edf4);          /* text-primary */
        --muted: light-dark(#46505f, #9aa6b8);         /* text-secondary */
        --line: light-dark(#c3ccd8, #3a4356);          /* border-emphasized */
        --accent: light-dark(#003f7a, #2563eb);        /* accent */
        --accent-hover: light-dark(#002d58, #53a2ff);  /* accent-hover */
        --accent-text: light-dark(#ffffff, #ffffff);  /* on-accent */
        --danger: light-dark(#7b0210, #ffb2b8);        /* text-red */
      }
      * { box-sizing: border-box; }
      body {
        min-height: 100dvh;
        margin: 0;
        display: grid;
        place-items: center;
        padding: clamp(1rem, 4vw, 3rem);
        background: var(--page);
        color: var(--text);
      }
      main {
        width: min(100%, 30rem);
        padding: clamp(1.5rem, 5vw, 2.5rem);
        border: 1px solid var(--line);
        border-radius: 0.875rem;
        background: var(--panel);
        box-shadow: 0 1.25rem 4rem light-dark(#d4ddd780, #06090780);
      }
      .wordmark {
        margin: 0 0 2.75rem;
        color: var(--muted);
        font-size: 0.75rem;
        font-weight: 600;
        letter-spacing: 0.12em;
        text-transform: uppercase;
      }
      h1 {
        max-width: 10ch;
        margin: 0;
        font-size: clamp(2rem, 8vw, 3rem);
        line-height: 1.05;
        letter-spacing: -0.045em;
      }
      .intro {
        margin: 1rem 0 2rem;
        color: var(--muted);
        font-size: 1rem;
        line-height: 1.6;
      }
      form { display: grid; gap: 0.75rem; }
      label {
        font-size: 0.875rem;
        font-weight: 600;
      }
      input {
        width: 100%;
        min-height: 3rem;
        border: 1px solid var(--line);
        border-radius: 0.625rem;
        padding: 0.75rem 0.875rem;
        background: var(--page);
        color: var(--text);
        font: inherit;
      }
      input:focus-visible {
        outline: 3px solid color-mix(in srgb, var(--accent) 42%, transparent);
        outline-offset: 2px;
        border-color: var(--accent);
      }
      .help {
        margin: 0 0 0.5rem;
        color: var(--muted);
        font-size: 0.8125rem;
        line-height: 1.5;
      }
      button {
        min-height: 3rem;
        border: 1px solid var(--accent);
        border-radius: 0.625rem;
        padding: 0.75rem 1rem;
        background: var(--accent);
        color: var(--accent-text);
        font: inherit;
        font-weight: 700;
        cursor: pointer;
        transition: transform 150ms cubic-bezier(0.2, 0.8, 0.2, 1);
      }
      button:hover { transform: translateY(-1px); background: var(--accent-hover); }
      button:active { transform: translateY(0); }
      button:disabled { cursor: wait; opacity: 0.7; }
      button:focus-visible {
        outline: 3px solid color-mix(in srgb, var(--accent) 38%, transparent);
        outline-offset: 3px;
      }
      .error {
        margin: 0.5rem 0 0;
        color: var(--danger);
        font-size: 0.875rem;
        line-height: 1.5;
      }
      [hidden] { display: none; }
      @media (prefers-reduced-motion: reduce) {
        button { transition: none; }
      }
      @media (max-width: 26rem) {
        main { padding: 1.5rem; }
      }
    </style>
  </head>
  <body>
    <main aria-labelledby="login-title">
      <p class="wordmark">Cubecloud Foundry</p>
      <h1 id="login-title">Operator sign in</h1>
      <p class="intro">Enter the console token retrieved from the console host. The server exchanges it for a short-lived browser session.</p>
      <form id="console-login">
        <label for="console-token">Operator token</label>
        <input
          type="password"
          id="console-token"
          name="console-token"
          autocomplete="current-password"
          aria-describedby="console-token-help console-login-error"
          required
        >
        <p id="console-token-help" class="help">Only the short-lived session is stored in this origin. The operator token is never written to cookies or page storage.</p>
        <p id="console-login-error" class="error" role="alert" aria-live="polite" hidden></p>
        <button type="submit">Open console</button>
      </form>
    </main>
    <script>
      const form = document.getElementById("console-login");
      const input = document.getElementById("console-token");
      const error = document.getElementById("console-login-error");
      const submit = form.querySelector("button[type=submit]");
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        error.hidden = true;
        error.textContent = "";
        submit.disabled = true;
        form.setAttribute("aria-busy", "true");
        const token = input.value;
        input.value = "";
        try {
          window.localStorage.removeItem(${JSON.stringify(CONSOLE_SESSION_STORAGE_KEY)});
          const response = await fetch("/api/console/bootstrap", {
            method: "POST",
            headers: { "x-console-token": token },
            credentials: "omit",
            cache: "no-store"
          });
          if (!response.ok) {
            throw new Error(
              response.status === 401
                ? "The operator token is invalid or expired."
                : response.status === 403
                  ? "The console rejected this page origin."
                  : "The console could not start a session."
            );
          }
          const session = await response.json();
          if (
            !session ||
            typeof session.sessionToken !== "string" ||
            !/^[A-Za-z0-9_-]{43}$/.test(session.sessionToken) ||
            !Number.isFinite(session.expiresAt) ||
            session.expiresAt <= Date.now()
          ) {
            throw new Error("The console returned an invalid browser session.");
          }
          window.localStorage.setItem(
            ${JSON.stringify(CONSOLE_SESSION_STORAGE_KEY)},
            JSON.stringify(session)
          );
          window.location.replace("/");
        } catch (failure) {
          error.textContent =
            failure instanceof Error
              ? failure.message
              : "The console could not start a session.";
          error.hidden = false;
          input.focus();
        } finally {
          submit.disabled = false;
          form.removeAttribute("aria-busy");
        }
      });
    </script>
  </body>
</html>`;
}

/** Serve the built renderer (out/renderer) with SPA fallback to
 *  index.html. The HTML response gets the /shim.js script injected
 *  BEFORE the bundle (the browser shell's contextBridge analog must
 *  exist before renderer code runs). Returns false when the request
 *  is not a static-asset request (caller continues API routing). */
export function serveRenderer(
  req: { method?: string; url?: string },
  res: {
    setHeader: (k: string, v: string) => void;
    write: (b: string) => unknown;
    end: (b?: unknown) => void;
    statusCode: number;
  },
  rendererRoot: string,
  requireBrowserSession = false,
): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname === "/health" ||
    url.pathname === "/console-prelude.js" ||
    url.pathname === "/shim.js" ||
    url.pathname === "/sign-in"
  ) return false;

  let rel: string;
  try {
    rel =
      url.pathname === "/"
        ? "index.html"
        : decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  } catch {
    // Malformed percent-encoding (e.g. "/%zz") — not a path we can serve.
    res.statusCode = 400;
    res.end(JSON.stringify({ success: false, error: "bad path encoding" }));
    return true;
  }
  const root = normalize(rendererRoot);
  // Append the platform separator (not a hardcoded "/") so Windows paths
  // contain rather than normalize-mismatch.
  const sep = root.includes("\\") ? "\\" : "/";
  const prefix = root.endsWith(sep) ? root : root + sep;
  const candidate = normalize(join(root, rel));
  if (!candidate.startsWith(prefix) && candidate !== root) {
    res.statusCode = 403;
    res.end(JSON.stringify({ success: false, error: "forbidden" }));
    return true;
  }
  const fileExists = existsSync(candidate) && statSync(candidate).isFile();
  const target = fileExists ? candidate : existsSync(join(rendererRoot, "index.html")) ? join(rendererRoot, "index.html") : null;
  if (target === null) {
    res.statusCode = 404;
    res.end(JSON.stringify({ success: false, error: "renderer not built (run electron-vite build)" }));
    return true;
  }
  const extension = extname(target).toLowerCase();
  if (extension === ".html") {
    // Inject the auth guard and shim before the first module script so the
    // shell cannot render without a live browser session.
    const html = readFileSync(target, "utf8");
    const injected =
      (requireBrowserSession
        ? '<script src="/console-prelude.js"></script>'
        : "") + '<script src="/shim.js"></script>';
    const moduleScript = /(<script[^>]*type="module"[^>]*>)/i;
    const patched = moduleScript.test(html)
      ? html.replace(moduleScript, `${injected}$1`)
      : html.replace(/(<head[^>]*>)/i, `$1${injected}`);
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    if (requireBrowserSession) {
      res.setHeader("set-cookie", CONSOLE_LEGACY_COOKIE_DELETION);
    }
    res.setHeader(
      "content-security-policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data:; manifest-src 'self'; connect-src 'self'; " +
        "base-uri 'self'; frame-ancestors 'none'",
    );
    res.setHeader("x-frame-options", "DENY");
    res.end(patched);
    return true;
  }

  res.setHeader("content-type", MIME[extension] ?? "application/octet-stream");
  createReadStream(target).pipe(res as never);
  return true;
}

export function renderConsoleSessionPrelude(): string {
  return `(() => {
  const key = ${JSON.stringify(CONSOLE_SESSION_STORAGE_KEY)};
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || "null");
    if (
      value &&
      typeof value.sessionToken === "string" &&
      /^[A-Za-z0-9_-]{43}$/.test(value.sessionToken) &&
      Number.isFinite(value.expiresAt) &&
      value.expiresAt > Date.now()
    ) {
      return;
    }
    window.localStorage.removeItem(key);
  } catch {
    try { window.localStorage.removeItem(key); } catch {}
  }
  window.location.replace("/sign-in");
})();`;
}

/** Generate the browser shim: window.hermesAPI + window.electron with
 *  the EXACT method surface of the desktop preload — seeded methods
 *  invoke the kernel over HTTP; every other bridge method degrades to
 *  a stable no-op result (the desktop's never-throws convention), so
 *  partial kernel coverage never crashes the renderer while the port
 *  catches up. The renderer code is unchanged — it calls
 *  window.hermesAPI.x(...) and gets a Promise, exactly like the
 *  contextBridge version. */
export function renderShimJs(
  registry: { list: () => Array<{ name: string; ipcChannel: string }> },
): string {
  const all = registry.list();
  // Subscription methods (`on*`) are NOT request/response: Electron returns the
  // unsubscribe function so `useEffect(() => api.onX(cb), [])` cleans up
  // properly. Generating them as `kernelInvoke` made them return a Promise,
  // and the first `off()` threw "destroy is not a function" — which is what
  // React reports for a non-callable useEffect cleanup. Measured 2026-11-03.
  const isSubscription = (name: string): boolean => /^on[A-Z]/.test(name);
  const methods = all
    .filter((r) => !isSubscription(r.name))
    .map(
      (r) =>
        r.name === "openExternal"
          ? "  openExternal: (url) => kernelOpenExternal(url),"
          : `  ${r.name}: (...args) => kernelInvoke("${r.name}", args),`,
    )
    .join("\n");
  const subscriptions = all
    .filter((r) => isSubscription(r.name))
    .map(
      (r) =>
        `  ${r.name}: (listener) => kernelSubscribe("${r.ipcChannel}", listener),`,
    )
    .join("\n");
  return `// Generated by console-backend/shell.ts — do not edit by hand.
// Browser transport shim: window.hermesAPI calls the kernel over HTTP
// instead of Electron IPC. Kernel-seeded methods (${registry.list().length}) transport
// as POST /api/console/<name>; UNSEEDED bridge methods resolve to a
// graceful degraded shape ({ success: false, degraded: true }) instead
// of throwing — the never-throws convention at the transport layer.
//
// Auth: /sign-in exchanges the operator token for an opaque browser session.
// Only that short-lived secret is read from origin-scoped localStorage and
// sent in a custom header. Cookies are never used.
// Generated ${new Date().toISOString()}.
const KERNEL_BASE = "";
const DEGRADED = Object.freeze({ success: false, degraded: true });
const CONSOLE_SESSION_KEY = ${JSON.stringify(CONSOLE_SESSION_STORAGE_KEY)};
function createConsoleClientId() {
  const crypto = window.crypto;
  if (crypto && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (crypto && typeof crypto.getRandomValues === "function") {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return "client-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}
// The browser session token is shared by tabs on the same origin. This
// document-local identity is deliberately NOT persisted in localStorage:
// every shell gets a fresh routing key for its own chat stream.
const consoleClientId = createConsoleClientId();
function redirectToConsoleSignIn() {
  try { window.localStorage.removeItem(CONSOLE_SESSION_KEY); } catch {}
  if (window.location.pathname !== "/sign-in") {
    window.location.replace("/sign-in");
  }
}
function readConsoleSession() {
  try {
    const value = JSON.parse(window.localStorage.getItem(CONSOLE_SESSION_KEY) || "null");
    if (
      value &&
      typeof value.sessionToken === "string" &&
      /^[A-Za-z0-9_-]{43}$/.test(value.sessionToken) &&
      Number.isFinite(value.expiresAt) &&
      value.expiresAt > Date.now()
    ) {
      return value.sessionToken;
    }
  } catch {}
  redirectToConsoleSignIn();
  return null;
}
function sessionHeaders(contentType) {
  const session = readConsoleSession();
  if (!session) return null;
  return {
    ...(contentType ? { "content-type": contentType } : {}),
    ${JSON.stringify(CONSOLE_SESSION_HEADER)}: session,
    ${JSON.stringify(CONSOLE_CLIENT_ID_HEADER)}: consoleClientId,
  };
}
const CUBECLOUD_BINARY_MARKER = "__cubecloud_binary";
const CUBECLOUD_BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const MAX_CONSOLE_BINARY_DEPTH = 512;
function encodeConsoleBase64(bytes) {
  let output = "";
  let pending = "";
  const append = (value) => {
    pending += value;
    if (pending.length >= 16_384) {
      output += pending;
      pending = "";
    }
  };
  let offset = 0;
  while (offset + 3 <= bytes.length) {
    const value =
      (bytes[offset] << 16) |
      (bytes[offset + 1] << 8) |
      bytes[offset + 2];
    append(
      CUBECLOUD_BASE64_ALPHABET[(value >>> 18) & 63] +
      CUBECLOUD_BASE64_ALPHABET[(value >>> 12) & 63] +
      CUBECLOUD_BASE64_ALPHABET[(value >>> 6) & 63] +
      CUBECLOUD_BASE64_ALPHABET[value & 63],
    );
    offset += 3;
  }
  const remaining = bytes.length - offset;
  if (remaining === 1) {
    const value = bytes[offset] << 16;
    append(
      CUBECLOUD_BASE64_ALPHABET[(value >>> 18) & 63] +
      CUBECLOUD_BASE64_ALPHABET[(value >>> 12) & 63] + "==",
    );
  } else if (remaining === 2) {
    const value = (bytes[offset] << 16) | (bytes[offset + 1] << 8);
    append(
      CUBECLOUD_BASE64_ALPHABET[(value >>> 18) & 63] +
      CUBECLOUD_BASE64_ALPHABET[(value >>> 12) & 63] +
      CUBECLOUD_BASE64_ALPHABET[(value >>> 6) & 63] + "=",
    );
  }
  return output + pending;
}
function decodeConsoleBase64(base64) {
  if (
    typeof base64 !== "string" ||
    base64.length % 4 !== 0 ||
    (base64.length > 0 && !/[A-Za-z0-9+/]/.test(base64[0]))
  ) {
    throw new Error("invalid Cubecloud binary base64 payload");
  }
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const firstPadding = base64.length - padding;
  for (let index = 0; index < firstPadding; index += 1) {
    if (CUBECLOUD_BASE64_ALPHABET.indexOf(base64[index]) === -1) {
      throw new Error("invalid Cubecloud binary base64 payload");
    }
  }
  if (base64.length > 0 && base64.slice(firstPadding) !== "=".repeat(padding)) {
    throw new Error("invalid Cubecloud binary base64 payload");
  }
  const length = (base64.length / 4) * 3 - padding;
  const bytes = new Uint8Array(length);
  let outputOffset = 0;
  for (let offset = 0; offset < base64.length; offset += 4) {
    const a = CUBECLOUD_BASE64_ALPHABET.indexOf(base64[offset]);
    const b = CUBECLOUD_BASE64_ALPHABET.indexOf(base64[offset + 1]);
    const c =
      base64[offset + 2] === "="
        ? 0
        : CUBECLOUD_BASE64_ALPHABET.indexOf(base64[offset + 2]);
    const d =
      base64[offset + 3] === "="
        ? 0
        : CUBECLOUD_BASE64_ALPHABET.indexOf(base64[offset + 3]);
    if (a < 0 || b < 0 || c < 0 || d < 0) {
      throw new Error("invalid Cubecloud binary base64 payload");
    }
    bytes[outputOffset] = (a << 2) | (b >>> 4);
    outputOffset += 1;
    if (base64[offset + 2] !== "=" && outputOffset < length) {
      bytes[outputOffset] = (b << 4) | (c >>> 2);
      outputOffset += 1;
    }
    if (base64[offset + 3] !== "=" && outputOffset < length) {
      bytes[outputOffset] = (c << 6) | d;
      outputOffset += 1;
    }
  }
  if (encodeConsoleBase64(bytes) !== base64) {
    throw new Error("invalid non-canonical Cubecloud binary base64 payload");
  }
  return bytes;
}
function transformConsoleBinary(value, direction, ancestors, depth) {
  if (depth > MAX_CONSOLE_BINARY_DEPTH) {
    throw new Error("console binary payload is nested too deeply");
  }
  if (direction === "encode") {
    const kind = Object.prototype.toString.call(value);
    if (value instanceof Uint8Array || kind === "[object Uint8Array]") {
      const bytes =
        value instanceof Uint8Array
          ? value
          : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      return {
        [CUBECLOUD_BINARY_MARKER]: true,
        base64: encodeConsoleBase64(bytes),
      };
    }
    if (kind === "[object ArrayBuffer]") {
      return {
        [CUBECLOUD_BINARY_MARKER]: true,
        base64: encodeConsoleBase64(new Uint8Array(value)),
      };
    }
  }
  if (value === null || typeof value !== "object") return value;
  if (direction === "encode" && typeof value.toJSON === "function") {
    const json = value.toJSON();
    if (json !== value) {
      return transformConsoleBinary(json, direction, ancestors, depth + 1);
    }
  }
  if (
    direction === "decode" &&
    value.type === "Buffer" &&
    Array.isArray(value.data) &&
    Object.keys(value).length === 2 &&
    value.data.every(
      (byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255,
    )
  ) {
    return new Uint8Array(value.data);
  }
  if (
    direction === "decode" &&
    value[CUBECLOUD_BINARY_MARKER] === true
  ) {
    const keys = Object.keys(value);
    if (
      keys.length !== 2 ||
      !Object.prototype.hasOwnProperty.call(
        value,
        CUBECLOUD_BINARY_MARKER,
      ) ||
      !Object.prototype.hasOwnProperty.call(value, "base64")
    ) {
      throw new Error("invalid Cubecloud binary tag");
    }
    return decodeConsoleBase64(value.base64);
  }
  if (ancestors.has(value)) {
    throw new Error("circular console binary payload");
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
function encodeConsoleBinary(value) {
  return transformConsoleBinary(value, "encode", new Set(), 0);
}
function decodeConsoleBinary(value) {
  return transformConsoleBinary(value, "decode", new Set(), 0);
}
function dispatchKernelEvent(data, listener) {
  let decoded;
  try {
    decoded = JSON.parse(data);
  } catch {
    listener(data);
    return;
  }
  listener(decodeConsoleBinary(decoded));
}
function findKernelEventBoundary(buffer) {
  let found = null;
  for (const marker of ["\\r\\n\\r\\n", "\\n\\n", "\\r\\r"]) {
    const index = buffer.indexOf(marker);
    if (
      index !== -1 &&
      (found === null || index < found.index || (index === found.index && marker.length > found.marker.length))
    ) {
      found = { index, marker };
    }
  }
  return found;
}
function drainKernelEventFrames(pending, listener) {
  let boundary = findKernelEventBoundary(pending);
  while (boundary) {
    const frame = pending.slice(0, boundary.index);
    pending = pending.slice(boundary.index + boundary.marker.length);
    const data = frame
      .split(/\\r\\n|\\r|\\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => {
        const value = line.slice(5);
        return value.startsWith(" ") ? value.slice(1) : value;
      })
      .join("\\n");
    if (data) dispatchKernelEvent(data, listener);
    boundary = findKernelEventBoundary(pending);
  }
  return pending;
}
async function consumeKernelEventStream(channel, listener, signal) {
  const headers = sessionHeaders();
  if (!headers) return false;
  const response = await fetch(
    KERNEL_BASE + "/api/events/" + encodeURIComponent(channel),
    {
      method: "POST",
      headers,
      credentials: "omit",
      cache: "no-store",
      signal,
    },
  );
  if (response.status === 401) {
    redirectToConsoleSignIn();
    return false;
  }
  if (!response.ok || !response.body) return false;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  while (true) {
    const part = await reader.read();
    if (part.done) {
      pending += decoder.decode();
      drainKernelEventFrames(pending, listener);
      break;
    }
    pending += decoder.decode(part.value, { stream: true });
    pending = drainKernelEventFrames(pending, listener);
  }
  return true;
}
async function keepKernelEventStreamOpen(channel, listener, signal) {
  const reconnectDelay = () => new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(() => resolve(), 1_000);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
  while (!signal.aborted) {
    try {
      const reconnect = await consumeKernelEventStream(channel, listener, signal);
      if (!reconnect || signal.aborted) return;
      await reconnectDelay();
    } catch (failure) {
      if (signal.aborted || (failure && failure.name === "AbortError")) return;
      await reconnectDelay();
    }
  }
}
// A subscription returns the unsubscribe FUNCTION, matching Electron. Called
// once by the React cleanup (or twice defensively — abort() is idempotent).
function kernelSubscribe(channel, listener) {
  const controller = new AbortController();
  keepKernelEventStreamOpen(channel, listener, controller.signal);
  return () => controller.abort();
}
function kernelOpenExternal(rawUrl) {
  if (typeof rawUrl !== "string") {
    return Promise.resolve({ success: false, error: "invalid URL" });
  }
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return Promise.resolve({ success: false, error: "invalid URL" });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:") {
    return Promise.resolve({ success: false, error: "unsafe URL blocked" });
  }
  const opened = window.open(url.href, "_blank", "noopener,noreferrer");
  if (opened) opened.opener = null;
  return Promise.resolve({ success: true, opened: url.href });
}
async function kernelInvoke(name, args) {
  const headers = sessionHeaders("application/json");
  if (!headers) throw new Error("console session required");
  const response = await fetch(KERNEL_BASE + "/api/console/" + encodeURIComponent(name), {
    method: "POST",
    headers,
    credentials: "omit",
    cache: "no-store",
    body: JSON.stringify(encodeConsoleBinary(args ?? [])),
  });
  if (response.status === 401) {
    redirectToConsoleSignIn();
  }
  if (!response.ok) {
    let message = "kernel HTTP " + response.status;
    try { message = (await response.json()).error ?? message; } catch {}
    throw new Error(message);
  }
  return decodeConsoleBinary(await response.json());
}
// Older renderer builds may still call Buffer.from(...) before crossing this
// transport. Keep that compatibility without changing the canonical wire
// format, which is tagged base64 handled above.
if (typeof globalThis.Buffer === "undefined") {
  globalThis.Buffer = {
    from: (input) =>
      input instanceof Uint8Array ? input : new Uint8Array(input),
  };
}
window.electron = {
  // The Electron contract for a subscription is "return the unsubscribe
  // function". Returning an object here made every consumer that stores the
  // handle and calls it throw "destroy is not a function" — which is what
  // React reports when a useEffect cleanup is not callable. Measured
  // 2026-11-03.
  on: (channel, listener) => kernelSubscribe(channel, listener),
  // Desktop-only window APIs degrade to no-ops in the browser shell.
  isElectron: false,
};
window.hermesAPI = new Proxy({
${methods}
${subscriptions}
}, {
  get(target, prop) {
    if (prop in target) return target[prop];
    if (typeof prop !== "string" || prop === "then") return undefined;
    // Unseeded bridge method — degrade, never crash (C1 finding:
    // the installer-wizard family probes inspectInstallTarget on
    // mount; the kernel dropped it with the wizard).
    //
    // LISTENER METHODS MUST RETURN AN UNSUBSCRIBE FUNCTION, NOT A PROMISE.
    //
    // The preload's 16 \`on*\` methods return \`() => void\`. Call sites write
    // \`useEffect(() => window.hermesAPI.onXxx(cb), [])\`, so the effect returns
    // whatever this proxy returns as its cleanup. React then calls it on
    // unmount — and a Promise is not a function, so it throws
    // "destroy_ is not a function" (React's internal cleanup variable name).
    // That is what broke the Settings panel in the browser shell.
    //
    // An unsubscribed listener has nothing to unregister, so a no-op is the
    // correct degraded shape. Returning DEGRADED here would be wrong for a
    // different reason: callers treat the return as a cleanup, not a result.
    if (prop.startsWith("on") && prop.length > 2 && prop[2] === prop[2].toUpperCase()) {
      return () => () => {};
    }
    return (...args) => Promise.resolve({ ...DEGRADED, method: prop });
  },
});
`;
}
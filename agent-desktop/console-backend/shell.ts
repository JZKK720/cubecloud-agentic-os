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
): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname.startsWith("/api/") || url.pathname === "/health" || url.pathname === "/shim.js") return false;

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
  if (target.endsWith(".html")) {
    // Inject the shim before the first module script so window.hermesAPI
    // exists before the renderer bundle executes (contextBridge analog).
    const html = readFileSync(target, "utf8");
    const patched = html.replace(
      /(<script[^>]*type="module"[^>]*>)/i,
      '<script src="/shim.js"></script>$1',
    );
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(patched);
    return true;
  }
  res.setHeader("content-type", MIME[extname(target).toLowerCase()] ?? "application/octet-stream");
  createReadStream(target).pipe(res as never);
  return true;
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
// Auth: the kernel sets a SameSite=Strict console_token cookie when it
// serves this shell's HTML, and the browser attaches it automatically
// (same-origin). No token appears in this file — a cross-origin page can
// load and execute a script without CORS, so an embedded token would leak.
// "credentials": "same-origin" is explicit rather than relying on the fetch
// default.
// Generated ${new Date().toISOString()}.
const KERNEL_BASE = "";
const DEGRADED = Object.freeze({ success: false, degraded: true });
// A subscription returns the unsubscribe FUNCTION, matching Electron. Called
// once by the React cleanup (or twice defensively — close() is idempotent).
function kernelSubscribe(channel, listener) {
  const source = new EventSource(
    KERNEL_BASE + "/api/events/" + encodeURIComponent(channel),
  );
  source.onmessage = (e) => {
    try { listener(JSON.parse(e.data)); } catch { listener(e.data); }
  };
  return () => source.close();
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
  const response = await fetch(KERNEL_BASE + "/api/console/" + encodeURIComponent(name), {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(tagBinary(args ?? [])),
  });
  if (!response.ok) {
    let message = "kernel HTTP " + response.status;
    try { message = (await response.json()).error ?? message; } catch {}
    throw new Error(message);
  }
  return reviveBinary(await response.json());
}
// JSON cannot carry binary. Stringifying a Uint8Array yields {"0":255,...} —
// an object no handler can read as bytes — and Buffer does not exist in a
// browser at all. Binary ARGUMENTS therefore arrived empty (dictation failed
// with "unsupported audio format (head=b'')"). Tag them here and untag
// kernel-side; reviveBinary is the inverse for responses. The renderer also
// calls Buffer.from(...) to build its transcription payload, so the shim
// installs a minimal Buffer below to keep that call site working.
function tagBinary(value) {
  // ArrayBuffer.isView is realm-safe; instanceof Uint8Array is not, and the
  // shim may run against bytes from another realm.
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    const bytes = ArrayBuffer.isView(value)
      ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : new Uint8Array(value);
    return { __kernelBinary: true, data: Array.from(bytes) };
  }
  if (Array.isArray(value)) return value.map(tagBinary);
  if (!value || typeof value !== "object") return value;
  if (typeof File !== "undefined" && value instanceof File) return value;
  for (const key of Object.keys(value)) {
    value[key] = tagBinary(value[key]);
  }
  return value;
}
// The kernel ships Node Buffers as {"type":"Buffer","data":[...]} because JSON
// has no binary type. Electron handed the renderer a real Buffer, so consumers
// pass it to Uint8Array or Buffer.from; fed the plain object that yields an
// empty array and the bytes are silently dropped — TTS produced valid MP3 that
// never played. Rebuild Buffers at the transport boundary.
function reviveBinary(value) {
  if (Array.isArray(value)) return value.map(reviveBinary);
  if (!value || typeof value !== "object") return value;
  if (value.type === "Buffer" && Array.isArray(value.data)) {
    return new Uint8Array(value.data);
  }
  for (const key of Object.keys(value)) {
    value[key] = reviveBinary(value[key]);
  }
  return value;
}
// The renderer calls Buffer.from(arrayBuffer) before handing bytes to STT.
// That identifier exists in Electron's nodeIntegration but not in a browser,
// where the call threw before the IPC ever happened. A minimal shim keeps the
// call site correct in both worlds; it produces a Uint8Array, which tagBinary
// transports as real bytes.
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
  on: (channel, listener) => {
    const source = new EventSource(KERNEL_BASE + "/api/events/" + encodeURIComponent(channel));
    source.onmessage = (e) => {
      try { listener(JSON.parse(e.data)); } catch { listener(e.data); }
    };
    return () => source.close();
  },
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
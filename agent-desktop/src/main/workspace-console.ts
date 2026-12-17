// Workspace console embed — main-process half of contract row C (P2)
// (`docs/plans/2026-10-06-cubecloud-agent-integration-plan.md` §5.2 row C;
// `docs/plans/2026-10-06-workspace-agentic-os-coordination-matrix.md`).
//
// The renderer screen (`screens/WorkspaceConsole/WorkspaceConsole.tsx`)
// deliberately renders no `<webview>`: the console manages the workspace
// through its HTTP API, not by embedding its UI. This module keeps the
// allow-list + preference-hardening utilities that a future embed would
// need, and that the existing `isAllowedWebviewUrl` /
// `hardenWebviewPreferences` in `security.ts` provide the primitives for,
// so the console's own loopback-origin rules are enforced in one place.
//
// Design rules (from the plan):
//   - Loopback http only, ports 1024–65535 (same class as
//     `isAllowedWebviewUrl`) — never arbitrary remote URLs.
//   - Hardened guest: no preload, sandbox + contextIsolation + webSecurity.
//   - Attached webContents deny window.open and gate navigation/redirects.
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import type { WebPreferences, WebContents } from "electron";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function parseUrl(rawUrl: unknown): URL | null {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") return null;
  try {
    return new URL(rawUrl);
  } catch {
    return null;
  }
}

/** Loopback-http gate for the console embed (the row-C allow-list class;
 *  mirrors `isAllowedWebviewUrl` semantics so the two stay consistent). */
export function isAllowedWorkspaceConsoleUrl(rawUrl: unknown): rawUrl is string {
  const url = parseUrl(rawUrl);
  if (!url || url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase();
  if (!LOCAL_HOSTS.has(host)) return false;
  const port = Number(url.port);
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

/**
 * The origin the embed receives.
 *
 * `resolveWorkspaceTarget()` is the ONE answer to "which workspace am I
 * talking to?" — SSH tunnel, then persisted setting, then operator env, then
 * loopback :6767. Its result is then clamped to the embed allow-list, because
 * an operator `CUBECLOUD_AGENT_URL` may be a container DNS name that this
 * hardened webview correctly refuses.
 *
 * This used to call `normalizeWorkspaceOrigin(null)` directly, which always
 * returns null (it rejects non-strings), so every configured source was
 * discarded and the embed silently pointed at :6767 no matter what.
 */
export function resolveWorkspaceConsoleUrl(
  resolveTarget: () => string,
  normalize: (raw: string | null | undefined) => string | null,
  fallback: string,
): string {
  let target = resolveTarget();
  try {
    const url = new URL(target);
    if (url.hostname.toLowerCase() === "host.docker.internal") {
      url.hostname = "127.0.0.1";
      target = url.toString();
    }
  } catch {
    // Let the supplied normalizer reject malformed values below.
  }
  return normalize(target) ?? fallback;
}

/** Strip preload and force the hardened guest preferences for the embed. */
export function hardenWebviewPreferences(
  webPreferences: WebPreferences,
): WebPreferences {
  delete webPreferences.preload;
  // Electron's WebPreferences type only declares `preload`; older
  // runtimes also honored `preloadURL` — delete it defensively if a
  // caller set it, without assuming the property exists.
  if ("preloadURL" in webPreferences) {
    delete (webPreferences as { preloadURL?: string }).preloadURL;
  }
  webPreferences.nodeIntegration = false;
  webPreferences.contextIsolation = true;
  webPreferences.sandbox = true;
  webPreferences.webSecurity = true;
  webPreferences.allowRunningInsecureContent = false;
  return webPreferences;
}

/** Harden a webview's guest webContents: deny window.open, gate
 *  will-navigate / will-redirect to the row-C allow-list. */
export function hardenAttachedWebContents(webContents: WebContents): void {
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", (event, url) => {
    if (!isAllowedWorkspaceConsoleUrl(url)) {
      event.preventDefault();
    }
  });
  webContents.on("will-redirect", (event, url) => {
    if (!isAllowedWorkspaceConsoleUrl(url)) {
      event.preventDefault();
    }
  });
}

export type { WebPreferences, WebContents };
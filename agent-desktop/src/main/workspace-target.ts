// workspace-target.ts — the ONE place that answers "which AI Workspace am
// I talking to?".
//
// Before this module the answer was scattered: `CUBECLOUD_AGENT_URL` was
// read in exactly two places (both env-only — no persistence, no settings
// surface), and `ssh-tunnel.ts` exposed `getSshTunnelUrl()` that nothing in
// the workspace family consumed. The practical consequence: an operator
// could *start* an SSH tunnel and the console would still probe loopback,
// because no module consulted the tunnel. "Remote" only half-worked.
//
// Precedence, most-specific first:
//   1. tunnel   — an active SSH tunnel IS the operator's explicit remote
//                 choice; its local end is already loopback.
//   2. setting  — a persisted, USER-entered origin. Loopback-only.
//   3. env      — `CUBECLOUD_AGENT_URL`, OPERATOR-set. May be a container
//                 DNS name, so NOT loopback-restricted.
//   4. default  — loopback :6767.
//
// The two validation regimes differ on purpose and mirror the shipped
// hardened-webview posture: user input is loopback-restricted, operator
// configuration is trusted.
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { getConnectionConfig, readDesktopConfig } from "./config";
import { getSshTunnelUrl } from "./ssh-tunnel";
import {
  CUBECLOUD_AGENT_DEFAULT_URL,
  normalizeWorkspaceOrigin,
  resolveWorkspaceActionOrigin,
} from "./cubecloud-agent-probe";

export { resolveWorkspaceActionOrigin };

/** desktop.json key holding a user-entered workspace origin. Persisted
 *  separately from `remoteUrl` (which is the Hermes gateway) because the
 *  workspace is a different service on a different port. */
export const WORKSPACE_URL_SETTING_KEY = "workspaceUrl";

/** Read the persisted user setting. Malformed/absent desktop.json yields
 *  null so the resolver falls through instead of throwing. */
function readWorkspaceUrlSetting(): string | null {
  try {
    const value = readDesktopConfig()[WORKSPACE_URL_SETTING_KEY];
    return typeof value === "string" && value.trim() !== "" ? value : null;
  } catch {
    return null;
  }
}

/** Where the resolved origin came from — useful for UI attribution and for
 *  tests that assert precedence without guessing a URL. */
export type WorkspaceTargetSource = "tunnel" | "setting" | "env" | "default";

/** The transport shape of the target.
 *  - `local`  — loopback (direct, or the local end of an SSH tunnel)
 *  - `remote` — a non-loopback origin the operator configured */
export type WorkspaceTargetKind = "local" | "remote";

export interface WorkspaceTarget {
  baseUrl: string;
  kind: WorkspaceTargetKind;
  source: WorkspaceTargetSource;
}

/** Injectable dependencies so the precedence is testable without a real
 *  tunnel, a real profile, or a real env. All default to the production
 *  implementations. */
export interface WorkspaceTargetDeps {
  connectionMode?: () => string;
  sshTunnelUrl?: () => string | null;
  readSetting?: () => string | null;
  envUrl?: () => string | undefined;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** True when the URL's host is loopback. Unparseable counts as remote so a
 *  malformed value is never silently treated as local. */
function isLoopback(baseUrl: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(baseUrl).hostname.toLowerCase());
  } catch {
    return false;
  }
}

function kindOf(baseUrl: string): WorkspaceTargetKind {
  return isLoopback(baseUrl) ? "local" : "remote";
}

/**
 * Resolve the workspace origin. Never throws: a malformed or unacceptable
 * value falls through to the next source, ending at the loopback default.
 */
export function resolveWorkspaceTarget(
  deps: WorkspaceTargetDeps = {},
): WorkspaceTarget {
  const connectionMode = deps.connectionMode ?? (() => getConnectionConfig().mode);
  const sshTunnelUrl = deps.sshTunnelUrl ?? getSshTunnelUrl;
  const readSetting = deps.readSetting ?? readWorkspaceUrlSetting;
  const envUrl = deps.envUrl ?? (() => process.env.CUBECLOUD_AGENT_URL);

  // 1. SSH tunnel — only meaningful when the operator selected ssh mode, so
  //    a leftover tunnel from a previous session cannot hijack a local run.
  if (connectionMode() === "ssh") {
    const tunnel = sshTunnelUrl();
    if (tunnel) {
      const normalized = normalizeWorkspaceOrigin(tunnel);
      if (normalized) {
        return { baseUrl: normalized, kind: kindOf(normalized), source: "tunnel" };
      }
    }
  }

  // 2. Persisted user setting — loopback-only.
  const setting = readSetting();
  if (typeof setting === "string" && setting.trim() !== "") {
    const normalized = normalizeWorkspaceOrigin(setting);
    if (normalized) {
      return { baseUrl: normalized, kind: kindOf(normalized), source: "setting" };
    }
  }

  // 3. Operator env — trusted, any host.
  const fromEnv = envUrl();
  if (typeof fromEnv === "string" && fromEnv.trim() !== "") {
    const candidate = fromEnv.trim();
    try {
      const url = new URL(
        /^https?:\/\//i.test(candidate) ? candidate : `http://${candidate}`,
      );
      return {
        baseUrl: `${url.protocol}//${url.host}`,
        kind: kindOf(`${url.protocol}//${url.host}`),
        source: "env",
      };
    } catch {
      // fall through to the default
    }
  }

  // 4. Loopback default.
  return {
    baseUrl: CUBECLOUD_AGENT_DEFAULT_URL,
    kind: kindOf(CUBECLOUD_AGENT_DEFAULT_URL),
    source: "default",
  };
}

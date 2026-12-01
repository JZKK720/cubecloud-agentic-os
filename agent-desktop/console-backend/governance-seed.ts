// console-backend C1 — governance-relay seed (contract row G).
//
// Completes the kernel's console-contract coverage: the row-G
// capabilities that V2.10.80 shipped with module + IPC + preload. The
// sessions family (row D) was already bridged; these are the last two
// module surfaces in theElectron-free workspace-console family.

import {
  listGovernanceSurfaces,
  listPendingElicitations,
  resolveElicitation,
  type GovernanceVerdictBody,
} from "../src/main/cubecloud-agent-governance.ts";
import {
  authorizationHeader,
  clearWorkspaceCredential,
  pollForDeviceToken,
  readWorkspaceCredential,
  refreshWorkspaceCredential,
  requestDeviceAuthorization,
  workspaceCredentialPath,
} from "../src/main/workspace-client.ts";
import { CUBECLOUD_AGENT_DEFAULT_URL, normalizeWorkspaceOrigin } from "../src/main/cubecloud-agent-probe.ts";
import { ConsoleRouteRegistry } from "./registry.ts";

/** Governance module signatures take a plain string; the renderer's
 *  null-rawUrl convention maps to the normalized loopback default here. */
function baseOr(rawUrl: unknown): string {
  return (
    normalizeWorkspaceOrigin(typeof rawUrl === "string" ? rawUrl : null) ??
    CUBECLOUD_AGENT_DEFAULT_URL
  );
}

export function seedGovernance(registry: ConsoleRouteRegistry): void {
  // Row D (read-only elicitation inbox — the pre-verdict read)
  registry.register({
    name: "workspaceGovernanceElicitations",
    ipcChannel: "workspace-governance-elicitations",
    handler: async ([rawUrl, sessionId]) => {
      const base = baseOr(rawUrl);
      return listPendingElicitations(
        base,
        String(sessionId ?? ""),
        await authorizationHeader(base),
      );
    },
  });

  // Row G (the ONE console→workspace write: the human verdict).
  // Guarded: an empty elicitationId is rejected inside the module
  // before any POST (resolveElicitation's own client-side guard).
  registry.register({
    name: "workspaceGovernanceResolve",
    ipcChannel: "workspace-governance-resolve",
    handler: async ([rawUrl, sessionId, elicitationId, verdict]) => {
      const base = baseOr(rawUrl);
      return resolveElicitation(
        base,
        String(sessionId ?? ""),
        String(elicitationId ?? ""),
        (verdict ?? { action: "decline" }) as GovernanceVerdictBody,
        await authorizationHeader(base),
      );
    },
  });

  // Row R4 (registry-view of workspace scheduled tasks/policies/sharing)
  registry.register({
    name: "workspaceGovernanceSurfaces",
    ipcChannel: "workspace-governance-surfaces",
    handler: async ([rawUrl]) => {
      const base = baseOr(rawUrl);
      return listGovernanceSurfaces(base, await authorizationHeader(base));
    },
  });

  // ── Device grant (RFC 8628) — the multi-user credential path ──────
  // A remotely-reachable workspace serves several users, so the console needs
  // a per-user credential rather than none. Same client as the Electron IPC
  // surface, so the two front ends cannot drift.
  registry.register({
    name: "workspaceDeviceAuthorize",
    ipcChannel: "workspace-device-authorize",
    handler: async ([rawUrl]) => {
      const result = await requestDeviceAuthorization(baseOr(rawUrl));
      // `deviceCode` is a single-use grant handle that is inert until a browser
      // approves it — the tokens it eventually yields stay in the store.
      return {
        success: result.success,
        deviceCode: result.deviceCode,
        userCode: result.userCode,
        verificationUri: result.verificationUri,
        verificationUriComplete: result.verificationUriComplete,
        expiresIn: result.expiresIn,
        interval: result.interval,
        reason: result.reason,
        error: result.error,
      };
    },
  });

  registry.register({
    name: "workspaceDevicePoll",
    ipcChannel: "workspace-device-poll",
    handler: async ([rawUrl, options]) => {
      const opts = (options ?? {}) as {
        deviceCode?: string;
        interval?: number;
        expiresIn?: number;
      };
      const result = await pollForDeviceToken(baseOr(rawUrl), {
        deviceCode: String(opts.deviceCode ?? ""),
        interval: typeof opts.interval === "number" ? opts.interval : 5,
        expiresIn: typeof opts.expiresIn === "number" ? opts.expiresIn : 600,
      });
      return {
        success: result.success,
        polls: result.polls,
        reason: result.reason,
        expiresAt: result.credential?.expiresAt ?? null,
      };
    },
  });

  registry.register({
    name: "workspaceCredentialStatus",
    ipcChannel: "workspace-credential-status",
    handler: async ([rawUrl]) => {
      const credential = readWorkspaceCredential(baseOr(rawUrl));
      // Never returns the tokens themselves — only whether a session exists.
      return {
        signedIn: credential !== null,
        origin: credential?.origin ?? null,
        expiresAt: credential?.expiresAt ?? null,
        storePath: workspaceCredentialPath(),
      };
    },
  });

  registry.register({
    name: "workspaceCredentialRefresh",
    ipcChannel: "workspace-credential-refresh",
    handler: async ([rawUrl]) => {
      const result = await refreshWorkspaceCredential(baseOr(rawUrl));
      return {
        success: result.success,
        reason: result.reason,
        expiresAt: result.credential?.expiresAt ?? null,
      };
    },
  });

  registry.register({
    name: "workspaceCredentialSignOut",
    ipcChannel: "workspace-credential-sign-out",
    handler: async ([rawUrl]) => {
      clearWorkspaceCredential(baseOr(rawUrl));
      return { success: true };
    },
  });
}
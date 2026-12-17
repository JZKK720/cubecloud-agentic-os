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
  validateGovernanceVerdictBody,
} from "../src/main/cubecloud-agent-governance.ts";
import {
  normalizeTrustedWorkspaceOrigin,
  resolveWorkspaceActionOrigin,
} from "../src/main/cubecloud-agent-probe.ts";
import {
  authorizationHeader,
  pollForDeviceToken,
  publicWorkspaceCredentialRefreshResult,
  publicWorkspaceCredentialStatus,
  publicWorkspaceDevicePollResult,
  readWorkspaceCredential,
  refreshWorkspaceCredential,
  requestDeviceAuthorization,
  revokeWorkspaceCredential,
  validateWorkspaceDeviceAuthorizationOptions,
  type WorkspaceDevicePollOptions,
} from "../src/main/workspace-client.ts";
import type { WorkspaceDelegatedScope } from "../src/shared/workspace-scopes.ts";
import { resolveWorkspaceTarget } from "../src/main/workspace-target.ts";
import { ConsoleRouteRegistry } from "./registry.ts";

/** Resolve the console action target once, before auth lookup or I/O. */
function actionOrigin(rawUrl: unknown): string {
  const target = resolveWorkspaceActionOrigin(
    rawUrl,
    resolveWorkspaceTarget().baseUrl,
  );
  if (!target.ok) throw new TypeError(target.error);
  return target.baseUrl;
}

const workspaceDevicePollControllers = new Map<string, AbortController>();

function workspaceDevicePollKey(origin: string, deviceCode: string): string {
  return `${origin}\u0000${deviceCode}`;
}

function cancellationOrigin(rawUrl: unknown): string {
  if (rawUrl === null || rawUrl === undefined) return actionOrigin(rawUrl);
  const origin =
    typeof rawUrl === "string"
      ? normalizeTrustedWorkspaceOrigin(rawUrl)
      : null;
  if (!origin) {
    throw new TypeError(
      "invalid workspace target: cancellation origin must be HTTP(S)",
    );
  }
  return origin;
}

function cancelWorkspaceDevicePoll(
  origin: string,
  deviceCode: string,
): boolean {
  const key = workspaceDevicePollKey(origin, deviceCode);
  const controller = workspaceDevicePollControllers.get(key);
  if (!controller) return false;
  workspaceDevicePollControllers.delete(key);
  controller.abort();
  return true;
}

export function seedGovernance(registry: ConsoleRouteRegistry): void {
  // Row D (read-only elicitation inbox — the pre-verdict read)
  registry.register({
    name: "workspaceGovernanceElicitations",
    ipcChannel: "workspace-governance-elicitations",
    handler: async ([rawUrl, sessionId]) => {
      const base = actionOrigin(rawUrl);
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
      const base = actionOrigin(rawUrl);
      const rawVerdict =
        typeof verdict === "object" && verdict !== null
          ? (verdict as {
              action?: unknown;
              content?: unknown;
              targetSessionId?: unknown;
            })
          : {};
      const verdictBody = validateGovernanceVerdictBody(rawVerdict);
      const parentSessionId = String(sessionId ?? "");
      const targetSessionId =
        typeof rawVerdict.targetSessionId === "string" &&
        rawVerdict.targetSessionId.length > 0
          ? rawVerdict.targetSessionId
          : parentSessionId;
      return resolveElicitation(
        base,
        targetSessionId,
        String(elicitationId ?? ""),
        verdictBody,
        await authorizationHeader(base),
      );
    },
  });

  // Row R4 (registry-view of workspace scheduled tasks/policies/sharing)
  registry.register({
    name: "workspaceGovernanceSurfaces",
    ipcChannel: "workspace-governance-surfaces",
    handler: async ([rawUrl]) => {
      const base = actionOrigin(rawUrl);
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
    handler: async (args) => {
      if (args.length > 2) {
        throw new TypeError(
          "workspaceDeviceAuthorize accepts at most url and options arguments",
        );
      }
      const authorizationOptions =
        validateWorkspaceDeviceAuthorizationOptions(args[1]);
      const base = actionOrigin(args[0]);
      const result = await requestDeviceAuthorization(
        base,
        authorizationOptions ?? {},
      );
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
        scopes: result.scopes,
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
        expectedScopes?: unknown;
      };
      const base = actionOrigin(rawUrl);
      const pollOptions: WorkspaceDevicePollOptions = {
        deviceCode: String(opts.deviceCode ?? ""),
        interval: typeof opts.interval === "number" ? opts.interval : 5,
        expiresIn: typeof opts.expiresIn === "number" ? opts.expiresIn : 600,
        expectedScopes: Array.isArray(opts.expectedScopes)
          ? (opts.expectedScopes as WorkspaceDelegatedScope[])
          : [],
      };
      const key = workspaceDevicePollKey(base, pollOptions.deviceCode);
      workspaceDevicePollControllers.get(key)?.abort();
      const controller = new AbortController();
      workspaceDevicePollControllers.set(key, controller);
      try {
        const result = await pollForDeviceToken(base, {
          ...pollOptions,
          signal: controller.signal,
        });
        return publicWorkspaceDevicePollResult(result);
      } finally {
        if (workspaceDevicePollControllers.get(key) === controller) {
          workspaceDevicePollControllers.delete(key);
        }
      }
    },
  });

  registry.register({
    name: "workspaceDevicePollCancel",
    ipcChannel: "workspace-device-poll-cancel",
    handler: async ([rawUrl, deviceCode]) => {
      const base = cancellationOrigin(rawUrl);
      return cancelWorkspaceDevicePoll(base, String(deviceCode ?? ""));
    },
  });

  registry.register({
    name: "workspaceCredentialStatus",
    ipcChannel: "workspace-credential-status",
    handler: async ([rawUrl]) => {
      const base = actionOrigin(rawUrl);
      const credential = readWorkspaceCredential(base);
      // Never returns tokens; only safe session metadata and normalized scopes.
      return publicWorkspaceCredentialStatus(credential);
    },
  });

  registry.register({
    name: "workspaceCredentialRefresh",
    ipcChannel: "workspace-credential-refresh",
    handler: async (args) => {
      if (args.length > 2) {
        throw new TypeError(
          "workspaceCredentialRefresh accepts at most url and options arguments",
        );
      }
      const authorizationOptions =
        validateWorkspaceDeviceAuthorizationOptions(args[1]);
      const base = actionOrigin(args[0]);
      const result = await refreshWorkspaceCredential(
        base,
        authorizationOptions ?? {},
      );
      return publicWorkspaceCredentialRefreshResult(result);
    },
  });

  registry.register({
    name: "workspaceCredentialSignOut",
    ipcChannel: "workspace-credential-sign-out",
    handler: async ([rawUrl]) => {
      const base = actionOrigin(rawUrl);
      const result = await revokeWorkspaceCredential(base);
      return {
        success: result.success,
        reason: result.reason,
        error: result.error,
      };
    },
  });
}
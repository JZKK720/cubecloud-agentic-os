// Identity panel - the multi-user sign-in surface (design doc §10.3 item 3).
//
// The workspace is multi-user, so a remote console holds a per-user delegated
// token rather than nothing at all. The flow is RFC 8628: the desktop asks the
// server for a device code, shows the operator a short user code and a
// verification URI, and the operator approves it in a browser. The desktop polls
// until the token lands in the credential store.
//
// Two deliberate properties:
//
//   1. The code is displayed in a large, selectable, monospace block with a
//      copy button, because the operator has to read it off one screen and
//      type it into a browser on another device. This is the whole UX.
//   2. A token never reaches this component. `workspaceCredentialStatus`
//      returns only session metadata and normalized scopes, so there is
//      nothing secret here to leak into a DOM dump or a React devtools tree.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useCallback, useEffect, useState } from "react";
import {
  WORKSPACE_BUNDLE_PROMOTE_SCOPE,
  WORKSPACE_CONSOLE_SCOPES,
  WORKSPACE_MCP_MANAGE_SCOPE,
  type WorkspaceDelegatedScope,
} from "../../../../shared/workspace-scopes";
import { useI18n } from "../../components/useI18n";
import ScopeMatrix from "./ScopeMatrix";
import type { WorkspaceConsoleState } from "./useWorkspaceConsoleData";

interface PendingDevice {
  deviceCode: string;
  userCode: string;
  verificationUriComplete: string | null;
  expiresIn: number;
  interval: number;
  scopes: WorkspaceDelegatedScope[];
}

export default function IdentityPanel({
  data,
}: {
  data: WorkspaceConsoleState;
}): React.JSX.Element {
  const { t, locale } = useI18n();
  const [pending, setPending] = useState<PendingDevice | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const origin = data.probe?.baseUrl ?? null;
  const signedIn = data.identity?.signedIn ?? false;
  const grantedScopes = data.identity?.scopes ?? [];
  const reload = data.reload;
  const includeMcpScope = grantedScopes.includes(WORKSPACE_MCP_MANAGE_SCOPE);
  const includeBundleScope = grantedScopes.includes(
    WORKSPACE_BUNDLE_PROMOTE_SCOPE,
  );
  const manifest = data.manifest.status === "ok" ? data.manifest.data : null;
  const localAuthority = manifest !== null && !manifest.auth.enabled;

  const start = useCallback(async (): Promise<void> => {
    setMessage(null);
    if (!origin) return;
    const result = await window.hermesAPI.workspaceDeviceAuthorize(
      origin,
      { includeMcpScope, includeBundleScope },
    );
    if (!result.success || !result.deviceCode || !result.userCode) {
      // Every failure reason is a different operator action, so translate it
      // rather than showing a generic error.
      const reason =
        result.reason === "invalid_client"
          ? t("workspaceConsole.identityBadSecret", {
              defaultValue:
                "The workspace rejected this client. Set the matching client secret in Settings.",
            })
          : t("workspaceConsole.identityUnreachable", {
              defaultValue:
                "The workspace is not reachable. Check the origin above.",
            });
      setMessage(result.error ? `${reason} (${result.error})` : reason);
      return;
    }
    setPending({
      deviceCode: result.deviceCode,
      userCode: result.userCode,
      verificationUriComplete: result.verificationUriComplete,
      expiresIn: result.expiresIn,
      interval: result.interval,
      scopes: result.scopes,
    });
    window.hermesAPI.openExternal(
      result.verificationUriComplete ?? result.verificationUri ?? origin ?? "",
    );
  }, [includeBundleScope, includeMcpScope, origin, t]);

  // Poll once approved. The main process owns the retry loop and the store
  // write; this effect only supervises and reports.
  useEffect(() => {
    if (!pending) return;
    if (!origin) return;
    let disposed = false;
    let settled = false;
    void (async () => {
      let result: Awaited<
        ReturnType<Window["hermesAPI"]["workspaceDevicePoll"]>
      >;
      try {
        result = await window.hermesAPI.workspaceDevicePoll(origin, {
          deviceCode: pending.deviceCode,
          interval: pending.interval,
          expiresIn: pending.expiresIn,
          expectedScopes: pending.scopes,
        });
      } catch {
        settled = true;
        if (disposed) return;
        setPending(null);
        setMessage(
          t("workspaceConsole.identityUnreachable", {
            defaultValue:
              "The workspace is not reachable. Check the origin above.",
          }),
        );
        return;
      }
      settled = true;
      if (disposed) return;
      setPending(null);
      if (result.success) {
        setMessage(
          t("workspaceConsole.identitySignedIn", {
            defaultValue: "Signed in.",
          }),
        );
        await reload();
        return;
      }
      if (result.reason === "cancelled") {
        setMessage(null);
        return;
      }
      setMessage(
        result.reason === "access_denied"
          ? t("workspaceConsole.identityDenied", {
              defaultValue: "The request was denied in the browser.",
            })
          : result.reason === "expired_token"
            ? t("workspaceConsole.identityExpired", {
                defaultValue: "The code expired. Start again.",
              })
            : result.reason === "invalid_client"
              ? t("workspaceConsole.identityBadSecret", {
                  defaultValue:
                    "The workspace rejected this client. Check the configured client secret.",
                })
              : t("workspaceConsole.identityUnreachable", {
                  defaultValue:
                    "Sign-in failed. Check the workspace and try again.",
              }),
      );
    })();
    return () => {
      disposed = true;
      if (!settled) {
        void window.hermesAPI
          .workspaceDevicePollCancel(origin, pending.deviceCode)
          .catch(() => false);
      }
    };
  }, [origin, pending, reload, t]);

  const copyCode = useCallback(async (): Promise<void> => {
    if (!pending) return;
    await navigator.clipboard.writeText(pending.userCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [pending]);

  const signOut = useCallback(async (): Promise<void> => {
    if (!origin) return;
    const result = await window.hermesAPI.workspaceCredentialSignOut(origin);
    if (!result.success) {
      const failure =
        result.reason === "credential_busy"
          ? t("workspaceConsole.identitySignOutBusy", {
              defaultValue:
                "Another Cubecloud process is updating this credential. Try signing out again shortly.",
            })
          : t("workspaceConsole.identitySignOutFailed", {
              defaultValue:
                "The workspace did not confirm sign-out. The local credential is still stored.",
            });
      const detail =
        result.reason === "credential_busy"
          ? undefined
          : (result.error ?? result.reason);
      setMessage(detail ? `${failure} (${detail})` : failure);
      await data.reload();
      return;
    }
    setMessage(null);
    await data.reload();
  }, [data, origin, t]);

  const refreshNow = useCallback(async (): Promise<void> => {
    if (!origin) return;
    const result = await window.hermesAPI.workspaceCredentialRefresh(
      origin,
      { includeMcpScope, includeBundleScope },
    );
    if (result.success) {
      setMessage(
        t("workspaceConsole.identityRefreshed", {
          defaultValue: "Session renewed.",
        }),
      );
    } else if (
      result.reason === "invalid_grant" ||
      result.reason === "expired_token" ||
      result.reason === "no_credential"
    ) {
      setMessage(
        t("workspaceConsole.identityRefreshRequired", {
          defaultValue: "This session is no longer valid. Sign in again.",
        }),
      );
    } else if (result.reason === "credential_busy") {
      setMessage(
        t("workspaceConsole.identityRefreshBusy", {
          defaultValue:
            "Another Cubecloud process is renewing this session. Try again shortly.",
        }),
      );
    } else if (result.reason === "unreachable") {
      setMessage(
        t("workspaceConsole.identityRefreshUnavailable", {
          defaultValue:
            "The workspace is unreachable. The local session was retained; try again.",
        }),
      );
    } else if (result.reason === "invalid_client") {
      setMessage(
        t("workspaceConsole.identityBadSecret", {
          defaultValue:
            "The workspace rejected this client. Check the configured client secret.",
        }),
      );
    } else {
      setMessage(
        t("workspaceConsole.identityRefreshFailed", {
          defaultValue:
            "The workspace returned an unusable renewal response. The local session was retained.",
        }),
      );
    }
    await data.reload();
  }, [
    includeBundleScope,
    includeMcpScope,
    origin,
    data,
    t,
  ]);

  return (
    <div className="workspace-console-card">
      <h3>
        {t("workspaceConsole.identityTitle", { defaultValue: "Your identity" })}
      </h3>
      <p className="workspace-console-muted">
        {localAuthority
          ? t("workspaceConsole.identityLocalHint", {
              defaultValue:
                "This workspace is in local single-user mode. Its manifest is the authority for this desktop.",
            })
          : t("workspaceConsole.identityHint", {
              defaultValue:
                "A shared workspace needs a per-user sign-in. The desktop requests a code, you approve it in a browser, and the resulting token stays on this machine.",
            })}
      </p>

      <dl className="workspace-console-identity">
        <dt>
          {t("workspaceConsole.identityOrigin", { defaultValue: "Workspace" })}
        </dt>
        <dd>
          {origin ??
            t("workspaceConsole.identityUnknown", {
              defaultValue: "not resolved",
            })}
        </dd>
        <dt>
          {t("workspaceConsole.identityState", { defaultValue: "Session" })}
        </dt>
        <dd>
          {localAuthority
            ? t("workspaceConsole.identityLocalAuthority", {
                defaultValue: "Local authority",
              })
            : signedIn
              ? t("workspaceConsole.identityActive", { defaultValue: "active" })
              : t("workspaceConsole.identityNone", {
                  defaultValue: "not signed in",
                })}
          {!localAuthority && signedIn && data.identity?.expiresAt ? (
            <span className="workspace-console-muted">
              {" - "}
              {t("workspaceConsole.identityExpires", {
                defaultValue: "expires",
              })}{" "}
              {new Date(data.identity.expiresAt).toLocaleTimeString(locale)}
            </span>
          ) : null}
        </dd>
      </dl>

      {!localAuthority && !signedIn ? (
        <section aria-labelledby="workspace-console-requested-access">
          <h4 id="workspace-console-requested-access">
            {t("workspaceConsole.identityRequestedAccess", {
              defaultValue: "Requested access",
            })}
          </h4>
          <ul className="workspace-console-list">
            {WORKSPACE_CONSOLE_SCOPES.map((scope) => (
              <li key={scope}>
                <code>{scope}</code>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {manifest ? (
        <ScopeMatrix
          manifest={manifest}
          grantedScopes={data.identity?.scopes ?? []}
          signedIn={signedIn}
        />
      ) : null}

      {!localAuthority && pending ? (
        <div className="workspace-console-device-code">
          <span className="workspace-console-muted">
            {t("workspaceConsole.identityEnterCode", {
              defaultValue:
                "Enter this code in the browser window that just opened:",
            })}
          </span>
          <code className="workspace-console-code">{pending.userCode}</code>
          <div className="workspace-control-header-actions">
            <button
              className="btn btn-secondary"
              onClick={() => void copyCode()}
            >
              {copied
                ? t("workspaceConsole.identityCopied", {
                    defaultValue: "Copied",
                  })
                : t("workspaceConsole.identityCopy", {
                    defaultValue: "Copy code",
                  })}
            </button>
            {pending.verificationUriComplete && (
              <button
                className="btn btn-secondary"
                onClick={() =>
                  window.hermesAPI.openExternal(
                    pending.verificationUriComplete!,
                  )
                }
              >
                {t("workspaceConsole.identityOpenBrowser", {
                  defaultValue: "Open approval page",
                })}
              </button>
            )}
            <button
              className="btn btn-secondary"
              onClick={() => {
                setPending(null);
                setMessage(null);
              }}
            >
              {t("workspaceConsole.cancel", { defaultValue: "Cancel" })}
            </button>
          </div>
        </div>
      ) : !localAuthority ? (
        <div className="workspace-control-header-actions">
          <button className="btn btn-primary" onClick={() => void start()}>
            {signedIn
              ? t("workspaceConsole.identityReauth", {
                  defaultValue: "Sign in again",
                })
              : t("workspaceConsole.identitySignIn", {
                  defaultValue: "Sign in",
                })}
          </button>
          {signedIn && (
            <>
              <button
                className="btn btn-secondary"
                onClick={() => void refreshNow()}
              >
                {t("workspaceConsole.identityRefresh", {
                  defaultValue: "Renew session",
                })}
              </button>
              <button
                className="btn btn-secondary"
                onClick={() => void signOut()}
              >
                {t("workspaceConsole.identitySignOut", {
                  defaultValue: "Sign out",
                })}
              </button>
            </>
          )}
        </div>
      ) : null}

      {message && <p className="workspace-console-muted">{message}</p>}
    </div>
  );
}

// Identity panel — the multi-user sign-in surface (design doc §10.3 item 3).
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
//      returns only `signedIn` / `expiresAt`, so there is nothing here to leak
//      into a DOM dump or a React devtools tree.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";
import type { WorkspaceConsoleState } from "./useWorkspaceConsoleData";

type Phase = "idle" | "awaiting" | "polling";

interface PendingDevice {
  deviceCode: string;
  userCode: string;
  verificationUriComplete: string | null;
  expiresIn: number;
  interval: number;
}

export default function IdentityPanel({
  data,
}: {
  data: WorkspaceConsoleState;
}): React.JSX.Element {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<Phase>("idle");
  const [pending, setPending] = useState<PendingDevice | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const origin = data.probe?.baseUrl ?? null;
  const signedIn = data.identity?.signedIn ?? false;

  const start = useCallback(async (): Promise<void> => {
    setMessage(null);
    const result = await window.hermesAPI.workspaceDeviceAuthorize(null);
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
              defaultValue: "The workspace is not reachable. Check the origin above.",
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
    });
    setPhase("awaiting");
    window.hermesAPI.openExternal(
      result.verificationUriComplete ?? result.verificationUri ?? origin ?? "",
    );
  }, [origin, t]);

  // Poll once approved. The main process owns the retry loop and the store
  // write; this effect only supervises and reports.
  useEffect(() => {
    if (!pending || phase !== "awaiting") return;
    let cancelled = false;
    setPhase("polling");
    void (async () => {
      const result = await window.hermesAPI.workspaceDevicePoll(null, {
        deviceCode: pending.deviceCode,
        interval: pending.interval,
        expiresIn: pending.expiresIn,
      });
      if (cancelled) return;
      if (result.success) {
        setPending(null);
        setPhase("idle");
        setMessage(
          t("workspaceConsole.identitySignedIn", { defaultValue: "Signed in." }),
        );
        await data.reload();
        return;
      }
      setPhase("awaiting");
      setMessage(
        result.reason === "access_denied"
          ? t("workspaceConsole.identityDenied", {
              defaultValue: "The request was denied in the browser.",
            })
          : result.reason === "expired_token"
            ? t("workspaceConsole.identityExpired", {
                defaultValue: "The code expired. Start again.",
              })
            : t("workspaceConsole.identityPending", {
                defaultValue: "Still waiting for approval in the browser…",
              }),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [pending, phase, data, t]);

  const copyCode = useCallback(async (): Promise<void> => {
    if (!pending) return;
    await navigator.clipboard.writeText(pending.userCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [pending]);

  const signOut = useCallback(async (): Promise<void> => {
    await window.hermesAPI.workspaceCredentialSignOut(null);
    setMessage(null);
    await data.reload();
  }, [data]);

  const refreshNow = useCallback(async (): Promise<void> => {
    const result = await window.hermesAPI.workspaceCredentialRefresh(null);
    setMessage(
      result.success
        ? t("workspaceConsole.identityRefreshed", {
            defaultValue: "Session renewed.",
          })
        : t("workspaceConsole.identityRefreshFailed", {
            defaultValue: "Could not renew the session. Sign in again.",
          }),
    );
    await data.reload();
  }, [data, t]);

  return (
    <div className="workspace-console-card">
      <h3>{t("workspaceConsole.identityTitle", { defaultValue: "Your identity" })}</h3>
      <p className="workspace-console-muted">
        {t("workspaceConsole.identityHint", {
          defaultValue:
            "A shared workspace needs a per-user sign-in. The desktop requests a code, you approve it in a browser, and the resulting token stays on this machine.",
        })}
      </p>

      <dl className="workspace-console-identity">
        <dt>{t("workspaceConsole.identityOrigin", { defaultValue: "Workspace" })}</dt>
        <dd>{origin ?? t("workspaceConsole.identityUnknown", { defaultValue: "not resolved" })}</dd>
        <dt>{t("workspaceConsole.identityState", { defaultValue: "Session" })}</dt>
        <dd>
          {signedIn
            ? t("workspaceConsole.identityActive", { defaultValue: "active" })
            : t("workspaceConsole.identityNone", { defaultValue: "not signed in" })}
          {signedIn && data.identity?.expiresAt ? (
            <span className="workspace-console-muted">
              {" — "}
              {t("workspaceConsole.identityExpires", { defaultValue: "expires" })}{" "}
              {new Date(data.identity.expiresAt).toLocaleTimeString(locale)}
            </span>
          ) : null}
        </dd>
      </dl>

      {pending ? (
        <div className="workspace-console-device-code">
          <span className="workspace-console-muted">
            {t("workspaceConsole.identityEnterCode", {
              defaultValue: "Enter this code in the browser window that just opened:",
            })}
          </span>
          <code className="workspace-console-code">{pending.userCode}</code>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => void copyCode()}>
              {copied
                ? t("workspaceConsole.identityCopied", { defaultValue: "Copied" })
                : t("workspaceConsole.identityCopy", { defaultValue: "Copy code" })}
            </button>
            {pending.verificationUriComplete && (
              <button
                className="btn btn-secondary"
                onClick={() =>
                  window.hermesAPI.openExternal(pending.verificationUriComplete!)
                }
              >
                {t("workspaceConsole.identityOpenBrowser", {
                  defaultValue: "Open approval page",
                })}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn btn-primary" onClick={() => void start()}>
            {signedIn
              ? t("workspaceConsole.identityReauth", { defaultValue: "Sign in again" })
              : t("workspaceConsole.identitySignIn", { defaultValue: "Sign in" })}
          </button>
          {signedIn && (
            <>
              <button className="btn btn-secondary" onClick={() => void refreshNow()}>
                {t("workspaceConsole.identityRefresh", { defaultValue: "Renew session" })}
              </button>
              <button className="btn btn-secondary" onClick={() => void signOut()}>
                {t("workspaceConsole.identitySignOut", { defaultValue: "Sign out" })}
              </button>
            </>
          )}
        </div>
      )}

      {message && <p className="workspace-console-muted">{message}</p>}
    </div>
  );
}

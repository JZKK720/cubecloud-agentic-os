import { useState, useEffect, useRef } from "react";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { Button } from "@astryxdesign/core/Button";
import { useI18n } from "./useI18n";

interface OAuthLoginModalProps {
  provider: string;
  providerLabel: string;
  profile?: string;
  onClose: () => void;
}

type Status = "running" | "success" | "error";

/**
 * Drives an interactive OAuth sign-in for a subscription provider.
 * Spawns `hermes auth add <provider> --type oauth` in the main process,
 * streams the CLI output here, and reports success/failure. The CLI
 * opens the system browser for the consent step.
 */
function OAuthLoginModal({
  provider,
  providerLabel,
  profile,
  onClose,
}: OAuthLoginModalProps): React.JSX.Element {
  const { t } = useI18n();
  const [log, setLog] = useState("");
  const [status, setStatus] = useState<Status>("running");
  const [error, setError] = useState("");
  const logRef = useRef<HTMLPreElement>(null);
  // The login subprocess is single-flight in the main process. React
  // StrictMode (dev) double-invokes effects, so guard against firing a
  // second `oauthLogin` that would just bounce off that guard.
  const startedRef = useRef(false);

  useEffect(() => {
    const cleanup = window.hermesAPI.onOAuthLoginProgress((chunk) => {
      setLog((prev) => prev + chunk);
    });
    if (!startedRef.current) {
      startedRef.current = true;
      window.hermesAPI
        .oauthLogin(provider, profile)
        .then((res) => {
          if (res.success) {
            setStatus("success");
          } else {
            setStatus("error");
            setError(res.error || t("providers.oauth.failed"));
          }
        })
        .catch((err: unknown) => {
          setStatus("error");
          setError((err as Error)?.message || t("providers.oauth.failed"));
        });
    }
    return cleanup;
  }, [provider, profile, t]);

  // Keep the streamed log scrolled to the newest line.
  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [log]);

  function handleClose(): void {
    // Abandoning a flow mid-OAuth: tell main to kill the CLI subprocess
    // so its loopback redirect server doesn't linger.
    if (status === "running") {
      void window.hermesAPI.cancelOAuthLogin();
    }
    onClose();
  }

  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
      purpose="required"
      width={560}
    >
      <Layout
        header={
          <DialogHeader
            title={`${t("providers.oauth.signIn")} — ${providerLabel}`}
            onOpenChange={(open) => {
              if (!open) handleClose();
            }}
          />
        }
        content={
          <LayoutContent isScrollable>
            {status === "running" && (
              <p className="oauth-login-status">
                {t("providers.oauth.runningHint")}
              </p>
            )}
            {status === "success" && (
              <div className="oauth-login-result oauth-login-result-success">
                ✓&nbsp;{t("providers.oauth.successHint")}
              </div>
            )}
            {status === "error" && (
              <div className="oauth-login-result oauth-login-result-error">
                ✗&nbsp;{error}
              </div>
            )}
            {log && (
              <pre className="settings-hermes-doctor" ref={logRef}>
                {log}
              </pre>
            )}
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider>
            <Button
              variant="primary"
              size="sm"
              label={status === "running" ? t("common.cancel") : t("common.close")}
              onClick={handleClose}
            />
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

export default OAuthLoginModal;

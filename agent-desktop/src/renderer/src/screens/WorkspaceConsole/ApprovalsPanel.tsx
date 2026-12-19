// Approvals panel - the console's ONE workspace write (contract row G).
//
// Delivers the human verdict to the workspace's resource-scoped resolve
// endpoint. Without a governance session id the panel is read-only
// guidance. The human is still the hand that signs: this screen only
// carries their decision.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useState } from "react";
import { useI18n } from "../../components/useI18n";
import type { WorkspaceConsoleState } from "./useWorkspaceConsoleData";

export default function ApprovalsPanel({
  data,
  sessionId,
  onGoToIdentity,
}: {
  data: WorkspaceConsoleState;
  sessionId: string | null;
  /** Offered when the inbox read failed, because the fix is usually a sign-in. */
  onGoToIdentity?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [auditWarning, setAuditWarning] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const decide = async (
    id: string,
    action: "accept" | "decline" | "cancel",
    targetSessionId: string | null,
  ): Promise<void> => {
    const origin = data.probe?.baseUrl;
    if (!sessionId || !origin) return;
    setBusy(true);
    setAuditWarning(false);
    setResolveError(null);
    try {
      const result = await window.hermesAPI.workspaceGovernanceResolve(
        origin,
        sessionId,
        id,
        targetSessionId ? { action, targetSessionId } : { action },
      );
      if (!result.success) {
        // 6767 answers 202 with matched:false for a verdict that matched
        // nothing (unknown/tombstoned id). The main process turns that into
        // success:false; show it instead of reloading as if it had landed.
        setResolveError(
          result.error ??
            t("workspaceConsole.approvalResolveFailed", {
              defaultValue: "The approval verdict was not delivered.",
            }),
        );
        return;
      }
      if (result.auditError) {
        setAuditWarning(true);
      }
      await data.reload();
    } catch (error) {
      setResolveError(
        error instanceof Error
          ? error.message
          : t("workspaceConsole.approvalResolveFailed", {
              defaultValue: "The approval verdict was not delivered.",
            }),
      );
    } finally {
      setBusy(false);
    }
  };

  if (!sessionId) {
    return (
      <div className="workspace-console-panel">
        <p className="workspace-console-muted">
          {t("workspaceConsole.approvalUnavailable", {
            defaultValue: "Approvals need a governance session id (Settings).",
          })}
        </p>
      </div>
    );
  }

  // The elicitation read already carries its own failure (`elicitationError`);
  // rendering it is the difference between "nobody is waiting on you" and
  // "the inbox could not be read". Branching on length alone showed the same
  // reassuring sentence for both.
  if (data.elicitationError) {
    return (
      <div className="workspace-console-panel">
        <div className="workspace-console-card">
          {auditWarning && (
            <p className="workspace-console-warning" role="status">
              {t("workspaceConsole.appliedNotAudited", {
                defaultValue:
                  "This action was applied but not audited. The audit record could not be saved.",
              })}
            </p>
          )}
          <p className="workspace-console-error">
            {t("workspaceConsole.approvalsUnreadable", {
              defaultValue: "The approval inbox could not be read.",
            })}
          </p>
          <p className="workspace-console-muted">{data.elicitationError}</p>
          {onGoToIdentity && (
            <button className="btn btn-secondary" onClick={onGoToIdentity}>
              {t("workspaceConsole.readSignIn", { defaultValue: "Go to Identity" })}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="workspace-console-panel">
      {auditWarning && (
        <p className="workspace-console-warning" role="status">
          {t("workspaceConsole.appliedNotAudited", {
            defaultValue:
              "This action was applied but not audited. The audit record could not be saved.",
          })}
        </p>
      )}
      {resolveError && (
        <p className="workspace-console-error" role="alert">
          {resolveError}
        </p>
      )}
      {data.elicitations.length === 0 ? (
        <p className="workspace-console-muted">
          {t("workspaceConsole.approvalsEmpty", {
            defaultValue: "Nothing waiting on you.",
          })}
        </p>
      ) : (
        data.elicitations.map((req) => (
          <div className="workspace-console-card" key={req.elicitationId}>
            <div className="workspace-console-row">
              <span>{req.message ?? req.elicitationId}</span>
              <span className="workspace-control-header-actions">
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() =>
                    void decide(
                      req.elicitationId,
                      "accept",
                      req.targetSessionId,
                    )
                  }
                >
                  {t("workspaceConsole.approve", { defaultValue: "Approve" })}
                </button>
                <button
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() =>
                    void decide(
                      req.elicitationId,
                      "decline",
                      req.targetSessionId,
                    )
                  }
                >
                  {t("workspaceConsole.decline", { defaultValue: "Decline" })}
                </button>
                <button
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() =>
                    void decide(
                      req.elicitationId,
                      "cancel",
                      req.targetSessionId,
                    )
                  }
                >
                  {t("workspaceConsole.cancel", { defaultValue: "Cancel" })}
                </button>
              </span>
            </div>
            {req.policyName && (
              <p className="workspace-console-muted">
                {t("workspaceConsole.approvalPolicy", { defaultValue: "Policy" })}:{" "}
                {req.policyName}
              </p>
            )}
          </div>
        ))
      )}
      {data.elicitationError && (
        <p className="workspace-console-error">{data.elicitationError}</p>
      )}
    </div>
  );
}

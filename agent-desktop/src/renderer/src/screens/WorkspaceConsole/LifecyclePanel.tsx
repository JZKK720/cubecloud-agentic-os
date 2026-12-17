// Workspace lifecycle is capability-honest: a browser kernel can report the
// state but cannot pretend it has adopted or started a Compose deployment.

import { useState } from "react";
import type { WorkspaceControlManifest } from "../../../../shared/workspace-control";
import { useI18n } from "../../components/useI18n";

type LifecycleStatus = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceLifecycleInspect"]>
>;
type LifecycleAction = "start" | "stop" | "restart";

interface LifecyclePanelProps {
  manifest: WorkspaceControlManifest | null;
  status: LifecycleStatus | null;
  origin?: string | null;
  onReload?: () => Promise<void>;
}

export default function LifecyclePanel({
  manifest,
  status,
  origin = null,
  onReload,
}: LifecyclePanelProps): React.JSX.Element {
  const { t } = useI18n();
  const [pending, setPending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [auditWarning, setAuditWarning] = useState(false);
  const [authorityWarning, setAuthorityWarning] = useState<string | null>(null);

  if (status?.desktopOnly) {
    return (
      <div className="workspace-lifecycle-panel">
        <section className="workspace-control-section">
          <h2 className="workspace-control-section-title">
            {t("workspaceConsole.lifecycleTitle", {
              defaultValue: "Workspace lifecycle",
            })}
          </h2>
          <p className="workspace-control-section-detail">
            {t("workspaceConsole.lifecycleDesktopOnly", {
              defaultValue:
                "Managed lifecycle is available in the desktop or operator CLI. Open this console in Cubecloud Foundry to adopt or control the Compose deployment.",
            })}
          </p>
        </section>
      </div>
    );
  }

  const state = status?.state;
  const adopted = state?.adopted === true;
  const localCli = state?.mode === "local-cli";
  const allowed = state?.actions ?? [];
  const reAdoptionRequired =
    status?.ok === false && /re-adopt/i.test(status.error ?? "");
  const canAdopt =
    (state !== undefined || reAdoptionRequired) &&
    !adopted &&
    manifest?.lifecycle.owner === "docker-compose" &&
    (manifest.lifecycle.mode === "external-attach" ||
      manifest.lifecycle.mode === "managed-compose") &&
    (manifest.lifecycle.adoptable ||
      manifest.lifecycle.mode === "managed-compose");

  async function reload(): Promise<void> {
    if (onReload) await onReload();
  }

  async function adopt(): Promise<void> {
    setPending("adopt");
    setActionError(null);
    setAuditWarning(false);
    setAuthorityWarning(null);
    try {
      const result = await window.hermesAPI.workspaceLifecycleAdopt(origin);
      if (result.cancelled) return;
      setAuthorityWarning(result.authorityError ?? null);
      if (!result.ok) {
        setActionError(
          result.error ??
            t("workspaceConsole.lifecycleAdoptFailed", {
              defaultValue: "Could not adopt this Compose deployment.",
            }),
        );
        return;
      }
      if (result.auditError) {
        setAuditWarning(true);
      }
      await reload();
    } catch (error) {
      setActionError(String(error));
    } finally {
      setPending(null);
    }
  }

  async function runAction(action: LifecycleAction): Promise<void> {
    setPending(action);
    setActionError(null);
    setAuditWarning(false);
    setAuthorityWarning(null);
    try {
      const result =
        action === "start"
          ? await window.hermesAPI.workspaceLifecycleStart(origin)
          : action === "stop"
            ? await window.hermesAPI.workspaceLifecycleStop(origin)
            : await window.hermesAPI.workspaceLifecycleRestart(origin);
      setAuthorityWarning(result.authorityError ?? null);
      if (!result.ok) {
        setActionError(
          result.error ??
            t("workspaceConsole.lifecycleActionFailed", {
              defaultValue: "The lifecycle action failed.",
            }),
        );
        return;
      }
      if (result.auditError) {
        setAuditWarning(true);
      }
      await reload();
    } catch (error) {
      setActionError(String(error));
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="workspace-lifecycle-panel">
      <section className="workspace-control-section">
        <div className="workspace-control-section-heading">
          <div>
            <h2 className="workspace-control-section-title">
              {t("workspaceConsole.lifecycleTitle", {
                defaultValue: "Workspace lifecycle",
              })}
            </h2>
            <p className="workspace-control-section-detail">
              {adopted
                ? t("workspaceConsole.lifecycleManagedHint", {
                    defaultValue:
                      "This desktop adopted the digest-pinned Compose deployment. Data volumes remain intact.",
                  })
                : localCli
                  ? t("workspaceConsole.lifecycleLocalHint", {
                      defaultValue:
                        "This desktop controls the workspace through its installed local CLI.",
                    })
                  : t("workspaceConsole.lifecycleExternalHint", {
                      defaultValue:
                        "The workspace is attached to externally managed Compose. Adoption adds guarded start, stop, and restart controls.",
                    })}
            </p>
          </div>
          <span
            className="workspace-control-contract-status"
            data-state={adopted || localCli ? "valid" : "unsupported"}
          >
            {adopted
              ? t("workspaceConsole.lifecycleAdopted", {
                  defaultValue: "Adopted",
                })
              : localCli
                ? t("workspaceConsole.lifecycleLocalCli", {
                    defaultValue: "Local CLI",
                  })
                : t("workspaceConsole.lifecycleExternal", {
                    defaultValue: "External attach",
                  })}
          </span>
        </div>

        {state ? (
          <dl className="workspace-control-facts workspace-lifecycle-facts">
            <div className="workspace-control-fact">
              <dt>
                {t("workspaceConsole.lifecycleMode", {
                  defaultValue: "Mode",
                })}
              </dt>
              <dd>{state.mode}</dd>
            </div>
            {state.deploymentId ? (
              <div className="workspace-control-fact">
                <dt>
                  {t("workspaceConsole.lifecycleDeployment", {
                    defaultValue: "Deployment",
                  })}
                </dt>
                <dd>{state.deploymentId}</dd>
              </div>
            ) : null}
            {state.composeProject ? (
              <div className="workspace-control-fact">
                <dt>
                  {t("workspaceConsole.lifecycleProject", {
                    defaultValue: "Compose project",
                  })}
                </dt>
                <dd>{state.composeProject}</dd>
              </div>
            ) : null}
            {state.expectedServices ? (
              <div className="workspace-control-fact">
                <dt>
                  {t("workspaceConsole.lifecycleServices", {
                    defaultValue: "Services",
                  })}
                </dt>
                <dd>{state.expectedServices.join(", ")}</dd>
              </div>
            ) : null}
          </dl>
        ) : (
          <p className="workspace-console-muted">
            {t("workspaceConsole.lifecycleUnavailable", {
              defaultValue: "Lifecycle status is unavailable.",
            })}
          </p>
        )}

        {status && !status.ok && !status.cancelled && status.error ? (
          <p className="workspace-console-error" role="alert">
            {status.error}
          </p>
        ) : null}
        {actionError ? (
          <p className="workspace-console-error" role="alert">
            {actionError}
          </p>
        ) : null}
        {auditWarning ? (
          <p className="workspace-console-warning" role="status">
            {t("workspaceConsole.appliedNotAudited", {
              defaultValue:
                "This action was applied but not audited. The audit record could not be saved.",
            })}
          </p>
        ) : null}
        {(authorityWarning ?? status?.authorityError) ? (
          <p className="workspace-console-warning" role="status">
            {authorityWarning ?? status?.authorityError}
          </p>
        ) : null}

        <div className="workspace-lifecycle-actions">
          {canAdopt ? (
            <button
              className="btn btn-primary"
              disabled={pending !== null}
              onClick={() => void adopt()}
            >
              {t("workspaceConsole.lifecycleAdoptAction", {
                defaultValue: "Adopt workspace",
              })}
            </button>
          ) : null}
          {(adopted || localCli) && allowed.includes("start") ? (
            <button
              className="btn btn-primary"
              disabled={pending !== null}
              onClick={() => void runAction("start")}
            >
              {t("workspaceConsole.lifecycleStartAction", {
                defaultValue: "Start workspace",
              })}
            </button>
          ) : null}
          {(adopted || localCli) && allowed.includes("stop") ? (
            <button
              className="btn btn-secondary"
              disabled={pending !== null}
              onClick={() => void runAction("stop")}
            >
              {t("workspaceConsole.lifecycleStopAction", {
                defaultValue: "Stop workspace",
              })}
            </button>
          ) : null}
          {adopted && allowed.includes("restart") ? (
            <button
              className="btn btn-secondary"
              disabled={pending !== null}
              onClick={() => void runAction("restart")}
            >
              {t("workspaceConsole.lifecycleRestartAction", {
                defaultValue: "Restart workspace",
              })}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

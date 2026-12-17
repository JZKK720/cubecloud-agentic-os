// Policies panel - the workspace policy registry and scheduled tasks
// (M1 read, contract row R4's registry-view duty). Older builds 404
// individual surfaces; those degrade to a tolerant "partial" note.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useI18n } from "../../components/useI18n";
import ReadState from "./ReadState";
import type { WorkspaceConsoleState } from "./useWorkspaceConsoleData";

function legacyShareLabel(share: unknown): string {
  if (typeof share === "string") return share;
  if (typeof share === "number" || typeof share === "boolean") {
    return String(share);
  }
  if (typeof share !== "object" || share === null) return "";
  const record = share as Record<string, unknown>;
  if (typeof record.name === "string") return record.name;
  if (typeof record.id === "string") return record.id;
  return JSON.stringify(share);
}

export default function PoliciesPanel({
  data,
  onGoToIdentity,
}: {
  data: WorkspaceConsoleState;
  onGoToIdentity?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();

  return (
    <div className="workspace-console-panel">
      <ReadState
        outcome={data.surfaces}
        onGoToIdentity={onGoToIdentity}
        emptyLabel={t("workspaceConsole.policiesEmpty", {
          defaultValue: "No policies reported.",
        })}
      >
        {(surfaces) =>
          surfaces === null ? (
            <p className="workspace-console-muted">
              {t("workspaceConsole.policiesEmpty", {
                defaultValue: "No policies reported.",
              })}
            </p>
          ) : (
            <>
              <div className="workspace-console-card">
                <strong>
                  {t("workspaceConsole.policiesTitle", {
                    defaultValue: "Policy registry",
                  })}
                </strong>
                {surfaces.policies.length === 0 ? (
                  <p className="workspace-console-muted">
                    {t("workspaceConsole.policiesEmpty", {
                      defaultValue: "No policies reported.",
                    })}
                  </p>
                ) : (
                  <ul className="workspace-console-list">
                    {surfaces.policies.map((p) => (
                      <li key={p.name}>
                        {p.name}
                        {p.mode ? ` · ${p.mode}` : ""}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="workspace-console-card">
                <strong>
                  {t("workspaceConsole.scheduledTitle", {
                    defaultValue: "Scheduled tasks",
                  })}
                </strong>
                {surfaces.scheduledTasks.length === 0 ? (
                  <p className="workspace-console-muted">
                    {t("workspaceConsole.scheduledEmpty", {
                      defaultValue: "No scheduled tasks reported.",
                    })}
                  </p>
                ) : (
                  <ul className="workspace-console-list">
                    {surfaces.scheduledTasks.map((s) => (
                      <li key={s.id ?? s.name}>{s.name}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="workspace-console-card">
                <strong>
                  {t("workspaceConsole.sharingTitle", {
                    defaultValue: "Sharing",
                  })}
                </strong>
                {surfaces.sharing ? (
                  <ul className="workspace-console-list">
                    {surfaces.sharing.mode && (
                      <li>
                        {t("workspaceConsole.sharingMode", {
                          defaultValue: "Mode",
                        })}
                        {`: ${surfaces.sharing.mode}`}
                      </li>
                    )}
                    {surfaces.sharing.options.length > 0 && (
                      <li>
                        {t("workspaceConsole.sharingOptions", {
                          defaultValue: "Options",
                        })}
                        {`: ${surfaces.sharing.options.join(", ")}`}
                      </li>
                    )}
                    {surfaces.sharing.publicSharingEnabled !== null && (
                      <li>
                        {t(
                          surfaces.sharing.publicSharingEnabled
                            ? "workspaceConsole.sharingPublicEnabled"
                            : "workspaceConsole.sharingPublicDisabled",
                          {
                            defaultValue: surfaces.sharing.publicSharingEnabled
                              ? "Public sharing enabled"
                              : "Public sharing disabled",
                          },
                        )}
                      </li>
                    )}
                    {surfaces.sharing.editable !== null && (
                      <li>
                        {t(
                          surfaces.sharing.editable
                            ? "workspaceConsole.sharingModeEditable"
                            : "workspaceConsole.sharingModeManaged",
                          {
                            defaultValue: surfaces.sharing.editable
                              ? "Sharing mode is editable"
                              : "Sharing mode is managed",
                          },
                        )}
                      </li>
                    )}
                    {surfaces.sharing.publicSharingEditable !== null && (
                      <li>
                        {t(
                          surfaces.sharing.publicSharingEditable
                            ? "workspaceConsole.sharingPublicEditable"
                            : "workspaceConsole.sharingPublicManaged",
                          {
                            defaultValue: surfaces.sharing.publicSharingEditable
                              ? "Public sharing is editable"
                              : "Public sharing is managed",
                          },
                        )}
                      </li>
                    )}
                  </ul>
                ) : surfaces.shares.length === 0 ? (
                  <p className="workspace-console-muted">
                    {t("workspaceConsole.sharingEmpty", {
                      defaultValue: "No shares reported.",
                    })}
                  </p>
                ) : (
                  <ul className="workspace-console-list">
                    {surfaces.shares.map((share, index) => (
                      <li key={`${legacyShareLabel(share)}:${index}`}>
                        {legacyShareLabel(share)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {surfaces.errors.length > 0 &&
                data.surfaces.status === "ok" && (
                <div className="workspace-console-card">
                  <p className="workspace-console-error">
                    {t("workspaceConsole.surfacesPartial", {
                      defaultValue:
                        "Some workspace surfaces are unavailable (older build).",
                    })}
                  </p>
                  <ul className="workspace-console-list">
                    {surfaces.errors.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )
        }
      </ReadState>
    </div>
  );
}

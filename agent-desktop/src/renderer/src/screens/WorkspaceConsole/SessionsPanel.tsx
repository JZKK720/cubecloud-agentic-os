// Sessions panel - read-only mirror of workspace sessions and agents
// (M3, contract row D: the console is a viewer, not the owner).
//
// Every state is named. A 401, a 403, a stub and a genuinely empty server all
// produce `data.length === 0`, so branching on length - as this panel used to -
// renders an expired credential as "No sessions reported." Each outcome gets
// its own affordance now, and the empty-success case stays quiet.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useI18n } from "../../components/useI18n";
import ReadState from "./ReadState";
import type { WorkspaceConsoleState } from "./useWorkspaceConsoleData";

export default function SessionsPanel({
  data,
  onGoToIdentity,
  onUseForIntegrations,
}: {
  data: WorkspaceConsoleState;
  onGoToIdentity?: () => void;
  onUseForIntegrations?: (sessionId: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  return (
    <div className="workspace-console-panel">
      <div className="workspace-console-card">
        <strong>
          {t("workspaceConsole.sessionsTitle", {
            defaultValue: "Workspace sessions",
          })}
        </strong>
        <ReadState
          outcome={data.sessions}
          onGoToIdentity={onGoToIdentity}
          emptyLabel={t("workspaceConsole.sessionsEmpty", {
            defaultValue: "No sessions reported.",
          })}
        >
          {(rows) => (
            <ul className="workspace-console-list">
              {rows.map((s) => {
                const sessionName = s.title ?? s.id;
                const actionLabel = t(
                  "workspaceConsole.integrationsUseSession",
                  {
                    defaultValue: "Use for integrations",
                  },
                );
                return (
                  <li className="workspace-console-session" key={s.id}>
                    <span className="workspace-console-session-copy">
                      {sessionName}
                      {s.status ? ` · ${s.status}` : ""}
                    </span>
                    {onUseForIntegrations && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        aria-label={t(
                          "workspaceConsole.integrationsUseSessionAria",
                          {
                            defaultValue: `Use ${sessionName} for integrations`,
                            session: sessionName,
                          },
                        )}
                        onClick={() => onUseForIntegrations(s.id)}
                      >
                        {actionLabel}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </ReadState>
      </div>

      <div className="workspace-console-card">
        <strong>
          {t("workspaceConsole.agentsTitle", {
            defaultValue: "Workspace agents",
          })}
        </strong>
        <ReadState
          outcome={data.agents}
          onGoToIdentity={onGoToIdentity}
          emptyLabel={t("workspaceConsole.agentsEmpty", {
            defaultValue: "No agents reported.",
          })}
        >
          {(rows) => (
            <ul className="workspace-console-list">
              {rows.map((a) => (
                <li key={a.id}>{a.name}</li>
              ))}
            </ul>
          )}
        </ReadState>
      </div>
    </div>
  );
}

import { useI18n } from "../../components/useI18n";
import {
  WORKSPACE_AUDIT_ROW_LIMIT,
  type WorkspaceAuditListRow,
} from "./useWorkspaceConsoleData";

interface AuditPanelProps {
  rows?: WorkspaceAuditListRow[];
  loading?: boolean;
  refreshing?: boolean;
  error?: string | null;
}

export default function AuditPanel({
  rows = [],
  loading = false,
  refreshing = false,
  error = null,
}: AuditPanelProps): React.JSX.Element {
  const { t } = useI18n();
  const visibleRows = rows.slice(0, WORKSPACE_AUDIT_ROW_LIMIT);
  const initialLoading = loading && !refreshing;
  const state = initialLoading
    ? "loading"
    : error
      ? "error"
      : visibleRows.length === 0
        ? "empty"
        : "ready";

  return (
    <section
      className="workspace-audit"
      data-audit-state={state}
      aria-labelledby="workspace-audit-title"
      aria-busy={loading}
    >
      <header className="workspace-audit-header">
        <div>
          <h2 id="workspace-audit-title">
            {t("workspaceConsole.auditTitle", {
              defaultValue: "Audit timeline",
            })}
          </h2>
          <p>
            {t("workspaceConsole.auditHint", {
              defaultValue:
                "Newest workspace control actions, with correlation IDs and outcomes. Audit details stay local.",
            })}
          </p>
        </div>
      </header>

      {initialLoading ? (
        <div className="workspace-audit-state">
          <p role="status" aria-live="polite">
            {t("workspaceConsole.auditLoading", {
              defaultValue: "Loading audit history",
            })}
          </p>
          <ol className="workspace-audit-skeleton" aria-hidden="true">
            {[0, 1, 2].map((item) => (
              <li key={item}>
                <span className="workspace-audit-skeleton-line" />
                <span className="workspace-audit-skeleton-line" />
              </li>
            ))}
          </ol>
        </div>
      ) : error ? (
        <p className="workspace-audit-state" role="alert">
          {t("workspaceConsole.auditReadFailed", {
            defaultValue: "Audit history could not be read.",
          })}
        </p>
      ) : visibleRows.length === 0 ? (
        <p className="workspace-audit-state" role="status">
          {t("workspaceConsole.auditEmpty", {
            defaultValue: "No audit actions recorded.",
          })}
        </p>
      ) : (
        <ol
          className="workspace-audit-timeline"
          aria-label={t("workspaceConsole.auditTimelineLabel", {
            defaultValue: "Audit timeline",
          })}
        >
          {visibleRows.map((row) => (
            <li
              className="workspace-audit-event"
              key={`${row.timestamp}:${row.actionId}`}
            >
              <div className="workspace-audit-event-header">
                <span
                  className="workspace-audit-status"
                  data-result={row.result}
                >
                  {resultLabel(row.result, t)}
                </span>
                <time
                  className="workspace-audit-time"
                  dateTime={row.timestamp}
                >
                  {row.timestamp}
                </time>
              </div>
              <dl className="workspace-audit-facts">
                <div>
                  <dt>
                    {t("workspaceConsole.auditActionId", {
                      defaultValue: "Action ID",
                    })}
                  </dt>
                  <dd>
                    <code>{row.actionId}</code>
                  </dd>
                </div>
                <div>
                  <dt>
                    {t("workspaceConsole.auditRequestId", {
                      defaultValue: "Request ID",
                    })}
                  </dt>
                  <dd>
                    <code>
                      {row.requestId ??
                        t("workspaceConsole.auditNotReported", {
                          defaultValue: "Not reported",
                        })}
                    </code>
                  </dd>
                </div>
                <div>
                  <dt>
                    {t("workspaceConsole.auditAction", {
                      defaultValue: "Action",
                    })}
                  </dt>
                  <dd>
                    <code>{row.action}</code>
                  </dd>
                </div>
                <div>
                  <dt>
                    {t("workspaceConsole.auditTarget", {
                      defaultValue: "Target",
                    })}
                  </dt>
                  <dd>
                    <code>
                      {row.target ??
                        t("workspaceConsole.auditNotReported", {
                          defaultValue: "Not reported",
                        })}
                    </code>
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function resultLabel(
  result: WorkspaceAuditListRow["result"],
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (result === "failure") {
    return t("workspaceConsole.auditFailure", {
      defaultValue: "Failure",
    });
  }
  if (result === "cancelled") {
    return t("workspaceConsole.auditCancelled", {
      defaultValue: "Cancelled",
    });
  }
  return t("workspaceConsole.auditSuccess", {
    defaultValue: "Success",
  });
}

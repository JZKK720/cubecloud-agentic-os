// WorkspaceConsole - the AI Workspace management surface (design §3,
// mechanisms M1-M4). Capability-honest tabs over the shipped workspace IPC.
//
// There is NO <webview> here: the console manages the workspace
// (lifecycle, provisioning, mirrors, governance) while the workspace's
// own chat/file UI stays in the browser (openExternal). Session truth
// is workspace-owned; this screen is a viewer plus the single approval
// verdict write.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useState } from "react";
import { ExternalLink, Refresh } from "../../assets/icons";
import { useI18n } from "../../components/useI18n";
import ApprovalsPanel from "./ApprovalsPanel";
import AuditPanel from "./AuditPanel";
import IdentityPanel from "./IdentityPanel";
import IntegrationsPanel from "./IntegrationsPanel";
import LifecyclePanel from "./LifecyclePanel";
import OverviewPanel from "./OverviewPanel";
import PoliciesPanel from "./PoliciesPanel";
import SessionsPanel from "./SessionsPanel";
import SettingsPanel from "./SettingsPanel";
import { useWorkspaceConsoleData } from "./useWorkspaceConsoleData";

type Tab =
  | "overview"
  | "settings"
  | "sessions"
  | "policies"
  | "approvals"
  | "identity"
  | "lifecycle"
  | "integrations"
  | "audit";

const TABS: Array<{ id: Tab; labelKey: string; fallback: string }> = [
  {
    id: "overview",
    labelKey: "workspaceConsole.tabOverview",
    fallback: "Overview",
  },
  {
    id: "settings",
    labelKey: "workspaceConsole.tabSettings",
    fallback: "Settings",
  },
  {
    id: "sessions",
    labelKey: "workspaceConsole.tabSessions",
    fallback: "Sessions & agents",
  },
  {
    id: "policies",
    labelKey: "workspaceConsole.tabPolicies",
    fallback: "Policies & sharing",
  },
  {
    id: "approvals",
    labelKey: "workspaceConsole.tabApprovals",
    fallback: "Approvals",
  },
  {
    id: "identity",
    labelKey: "workspaceConsole.tabIdentity",
    fallback: "Identity",
  },
  {
    id: "lifecycle",
    labelKey: "workspaceConsole.tabLifecycle",
    fallback: "Lifecycle",
  },
  {
    id: "integrations",
    labelKey: "workspaceConsole.tabIntegrations",
    fallback: "Integrations",
  },
  {
    id: "audit",
    labelKey: "workspaceConsole.tabAudit",
    fallback: "Audit",
  },
];

export default function WorkspaceConsole(): React.JSX.Element {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("overview");
  // Explicit operator-selected session for approvals and integrations.
  const [sessionId, setSessionId] = useState<string | null>(null);
  const data = useWorkspaceConsoleData(sessionId);
  const selectedSession = sessionId
    ? data.sessions.data.find((session) => session.id === sessionId) ?? null
    : null;
  const selectedAgent = selectedSession?.agentId
    ? data.agents.data.find((agent) => agent.id === selectedSession.agentId) ??
      null
    : null;
  const sessionMcpEditable = selectedAgent?.mcpServersEditable ?? null;

  async function openExternal(): Promise<void> {
    const url = await window.hermesAPI.workspaceConsoleUrl();
    await window.hermesAPI.openExternal(url);
  }

  return (
    <div className="screen workspace-console">
      <div className="workspace-console-header">
        <div>
          <h1>
            {t("workspaceConsole.title", { defaultValue: "AI Workspace" })}
          </h1>
          <p className="workspace-console-subtitle">
            {t("workspaceConsole.subtitle", {
              defaultValue:
                "Attach, supervise, configure, and govern the workspace. Chat and files stay in the workspace.",
            })}
          </p>
        </div>
        <div className="workspace-control-header-actions">
          {data.refreshing ? (
            <span
              className="workspace-console-muted"
              role="status"
              aria-live="polite"
              data-workspace-refreshing="true"
            >
              {t("workspaceConsole.refreshing", {
                defaultValue: "Refreshing…",
              })}
            </span>
          ) : null}
          <button
            className="btn btn-secondary"
            title={t("workspaceConsole.refresh", { defaultValue: "Refresh" })}
            disabled={data.refreshing}
            onClick={() => void data.reload()}
          >
            <Refresh size={14} />
            {t("workspaceConsole.refresh", { defaultValue: "Refresh" })}
          </button>
          <button
            className="btn btn-secondary"
            title={t("workspaceConsole.openExternal", {
              defaultValue: "Open in browser",
            })}
            onClick={() => void openExternal()}
          >
            <ExternalLink size={14} />
            {t("workspaceConsole.openExternal", {
              defaultValue: "Open in browser",
            })}
          </button>
        </div>
      </div>

      <nav
        className="workspace-console-tabs"
        aria-label={t("workspaceConsole.tabListLabel", {
          defaultValue: "Workspace console sections",
        })}
      >
        {TABS.map((entry) => (
          <button
            key={entry.id}
            id={`workspace-console-tab-${entry.id}`}
            type="button"
            className={`workspace-console-tab ${tab === entry.id ? "active" : ""}`}
            aria-current={tab === entry.id ? "page" : undefined}
            aria-controls={
              tab === entry.id
                ? `workspace-console-panel-${entry.id}`
                : undefined
            }
            onClick={() => setTab(entry.id)}
          >
            {t(entry.labelKey, { defaultValue: entry.fallback })}
          </button>
        ))}
      </nav>

      {data.loading && tab !== "audit" ? (
        <p className="workspace-console-muted" role="status" aria-live="polite">
          {t("common.loading", { defaultValue: "Loading…" })}
        </p>
      ) : (
        <div
          id={`workspace-console-panel-${tab}`}
          className="workspace-console-panel"
          role="tabpanel"
          aria-busy={data.refreshing || undefined}
          aria-labelledby={`workspace-console-tab-${tab}`}
        >
          {tab === "overview" && <OverviewPanel data={data} />}
          {tab === "settings" && (
            <SettingsPanel
              data={data}
              sessionId={sessionId}
              onSessionId={setSessionId}
            />
          )}
          {tab === "sessions" && (
            <SessionsPanel
              data={data}
              onGoToIdentity={() => setTab("identity")}
              onUseForIntegrations={(nextSessionId) => {
                setSessionId(nextSessionId);
                setTab("integrations");
              }}
            />
          )}
          {tab === "policies" && (
            <PoliciesPanel
              data={data}
              onGoToIdentity={() => setTab("identity")}
            />
          )}
          {tab === "approvals" && (
            <ApprovalsPanel
              data={data}
              sessionId={sessionId}
              onGoToIdentity={() => setTab("identity")}
            />
          )}
          {tab === "identity" && <IdentityPanel data={data} />}
          {tab === "lifecycle" && (
            <LifecyclePanel
              manifest={data.manifest.data}
              status={data.lifecycle}
              origin={data.probe?.baseUrl ?? null}
              onReload={data.reload}
            />
          )}
          {tab === "integrations" && (
            <IntegrationsPanel
              baseUrl={data.probe?.baseUrl ?? null}
              sessionId={sessionId}
              sessionMcpEditable={sessionMcpEditable}
              manifest={
                data.manifest.status === "ok" ? data.manifest.data : null
              }
              grantedScopes={data.identity?.scopes ?? []}
              onReload={data.reload}
              onUseSession={(nextSessionId) => setSessionId(nextSessionId)}
            />
          )}
          {tab === "audit" && (
            <AuditPanel
              rows={data.audit.data}
              loading={data.auditLoading}
              refreshing={data.refreshing}
              error={
                data.audit.status === "ok"
                  ? null
                  : (data.audit.error ?? "unavailable")
              }
            />
          )}
        </div>
      )}
    </div>
  );
}

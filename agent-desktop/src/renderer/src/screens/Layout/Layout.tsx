import { useState, useCallback, useEffect, lazy, Suspense } from "react";
// Screens are code-split: each screen chunk is fetched on first visit, not
// eagerly with the app shell. Type-only imports (ChatMessage,
// WorkspaceChatDraft) stay static so the type system sees them without
// pulling the implementation into the entry chunk.
import type { ChatMessage } from "../Chat/types";
import type { WorkspaceChatDraft } from "../Workspace/Workspace";
import type { AgentChatSession } from "@cubecloud/platform-core";
import type { Attachment } from "../../../../shared/attachments";
import { useApprovalInbox } from "../../hooks/useApprovalInbox";
import {
  dbItemsToChatMessages,
  type DbHistoryItem,
} from "../Chat/sessionHistory";
import VerifyWarningBanner from "../../components/VerifyWarningBanner";
import cubecloudMark from "../../assets/cubecloud-mark-ondark.svg";
import {
  ChatBubble,
  Settings as SettingsIcon,
  Download,
  Plans as PlansIcon,
  Boxes,
} from "../../assets/icons";
import {
  AppShell,
  Button,
  Dialog,
  DialogHeader,
  Layout as AstryxLayout,
  LayoutContent,
  LayoutFooter,
  SideNav,
  SideNavHeading,
  SideNavItem,
  Badge,
} from "@astryxdesign/core";
import { FileText as LicensingIcon } from "lucide-react";
import { useI18n } from "../../components/useI18n";
import RuntimeHub from "../RuntimeHub/Runtime";
import { RUNTIME_CARD_BY_VIEW, RUNTIME_GROUPS } from "../RuntimeHub/catalog";
import { useRuntimePins } from "../RuntimeHub/useRuntimePins";

// Lazy screen imports — keep the entry chunk small. Each screen becomes its
// own chunk. Chat is the default workbench surface; the rest load on first
// visit. RuntimeHub stays eager because it is the pinned-rail target.
const Chat = lazy(() => import("../Chat/Chat"));
const Sessions = lazy(() => import("../Sessions/Sessions"));
const Agents = lazy(() => import("../Agents/Agents"));
const Settings = lazy(() => import("../Settings/Settings"));
const Skills = lazy(() => import("../Skills/Skills"));
const Memory = lazy(() => import("../Memory/Memory"));
const Tools = lazy(() => import("../Tools/Tools"));
const Gateway = lazy(() => import("../Gateway/Gateway"));
const Models = lazy(() => import("../Models/Models"));
const Providers = lazy(() => import("../Providers/Providers"));
const Plans = lazy(() => import("../Plans/Plans"));
const Mcp = lazy(() => import("../Mcp/Mcp"));
const Workspace = lazy(() => import("../Workspace/Workspace"));
const WorkspaceConsole = lazy(() => import("../WorkspaceConsole/WorkspaceConsole"));
const Schedules = lazy(() => import("../Schedules/Schedules"));
const Soul = lazy(() => import("../Soul/Soul"));
const CodeGraph = lazy(() => import("../CodeGraph/CodeGraph"));
const EverOS = lazy(() => import("../EverOS/EverOS"));
const Headroom = lazy(() => import("../Headroom/Headroom"));
const Xerj = lazy(() => import("../Xerj/Xerj"));
const OpenViking = lazy(() => import("../OpenViking/OpenViking"));
const Foundry = lazy(() => import("../Foundry/Foundry"));
const Swarm = lazy(() => import("../Swarm/Swarm"));
const Knowledge = lazy(() => import("../Knowledge/Knowledge"));
type View =
  | "chat"
  | "sessions"
  | "plans"
  | "runtime"
  | "agents"
  | "soul"
  | "skills"
  | "tools"
  | "mcp"
  | "models"
  | "providers"
  | "memory"
  | "codegraph"
  | "everos"
  | "headroom"
  | "xerj"
  | "openviking"
  | "foundry"
  | "knowledge"
  | "workspace"
  | "workspaceConsole"
  | "swarm"
  | "schedules"
  | "gateway"
  | "settings";

const NAV_ITEMS = [
  { view: "chat", icon: ChatBubble, labelKey: "navigation.chat" },
  { view: "plans", icon: PlansIcon, labelKey: "navigation.plans" },
  { view: "runtime", icon: Boxes, labelKey: "navigation.runtime" },
  { view: "settings", icon: SettingsIcon, labelKey: "navigation.settings" },
] as const satisfies readonly {
  view: View;
  icon: typeof ChatBubble;
  labelKey: string;
}[];

/** Views grouped behind the Runtime hub. The rail keeps a single Runtime
 *  entry; pinned capabilities are surfaced alongside it via useRuntimePins. */
const RUNTIME_VIEWS: ReadonlySet<View> = new Set<View>(
  RUNTIME_GROUPS.flatMap((group) => group.cards.map((card) => card.view)),
);

// Localized through `navigation.legalStatusPoints.<index>` and
// `navigation.legalReplacementTrack.<index>`; the literals stay as the
// English source of truth and as the fallback for any locale that has
// not translated an index yet.
const LEGAL_STATUS_POINTS = [
  "Inherited desktop code still remains under the repository MIT license until the replacement boundary is cleared.",
  "Cubecloud-owned branding, managed connectors, premium workflows, and service layers can be kept on Cubecloud terms today.",
];

const LEGAL_REPLACEMENT_TRACK = [
  "Replace renderer shell and screen behavior from Cubecloud product specs instead of upstream structure.",
  "Replace main, preload, and IPC contracts around Cubecloud runtime, entitlement, and workspace concepts.",
  "Replace tests, scripts, and release automation under a provenance tracker before any license cutover.",
];

const LEGAL_WORKING_DOCS = [
  "docs/legal/CLEAN_ROOM_REPLACEMENT_PLAN.md",
  "docs/legal/PROVENANCE_TRACKER.md",
  "docs/legal/CUBECLOUD-EULA.md",
  "docs/legal/TRADEMARK_POLICY.md",
];

interface LayoutProps {
  verifyWarning?: boolean;
  onReinstall?: () => void;
  onDismissVerifyWarning?: () => void;
}

function Layout({
  verifyWarning,
  onReinstall,
  onDismissVerifyWarning,
}: LayoutProps = {}): React.JSX.Element {
  const { t } = useI18n();
  const [view, setView] = useState<View>("chat");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(
    () => {
      try {
        return localStorage.getItem("hermes-active-session") || null;
      } catch {
        return null;
      }
    },
  );
  const [activeProfile, setActiveProfile] = useState("default");
  const [workspaceDraft, setWorkspaceDraft] = useState<{
    nonce: string;
    text: string;
    attachments: Attachment[];
  } | null>(null);
  const [showLegalModal, setShowLegalModal] = useState(false);
  // Tabs lazy-mount on first visit, then stay mounted (display:none toggle).
  // Keeps IPC refetch / DOM rebuild off the tab-switch hot path.
  const [visitedViews, setVisitedViews] = useState<Set<View>>(
    () => new Set<View>(["chat"]),
  );
  const [recentSessions, setRecentSessions] = useState<AgentChatSession[]>([]);
  const [approvalRequest, setApprovalRequest] = useState(0);
  const approvals = useApprovalInbox();
  // MCP sidebar badge — shows enabled/total next to the MCP nav item.
  // null means "unknown / not loaded yet"; 0 is a real value.
  const [mcpCount, setMcpCount] = useState<{
    enabled: number;
    total: number;
  } | null>(null);

  // Fetch MCP status once on mount so the sidebar badge can show
  // enabled/total at a glance. Re-fetched after a successful
  // toggle/add/remove dispatched from the MCP screen.
  const refreshMcpCount = useCallback(async (): Promise<void> => {
    try {
      const list = await window.hermesAPI.listMcpServers(activeProfile);
      setMcpCount({
        enabled: list.filter((s) => s.enabled).length,
        total: list.length,
      });
    } catch {
      // Leave previous value alone on transient IPC failure so the
      // badge doesn't flicker empty while the user is mid-action.
    }
  }, [activeProfile]);

  useEffect(() => {
    void refreshMcpCount();
  }, [refreshMcpCount]);

  // Persist the active session ID so a renderer refresh (Ctrl+R,
  // devtools reload, or an unexpected crash) restores the same
  // conversation instead of landing on an empty chat. The transcript
  // itself is reloaded from state.db via getSessionMessages.
  useEffect(() => {
    try {
      if (currentSessionId) {
        localStorage.setItem("hermes-active-session", currentSessionId);
      } else {
        localStorage.removeItem("hermes-active-session");
      }
    } catch {
      /* localStorage may be unavailable in some sandboxed contexts */
    }
  }, [currentSessionId]);

  // Auto-resume the last active session on mount. Guards against
  // stale IDs (profile switch, DB wipe) by treating an empty DB
  // return as "session no longer exists" and clearing state.
  // When there is no persisted session id we mark restore complete
  // immediately — otherwise creating a session later in the session
  // would trigger this effect and overwrite the live chat.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (restored) return;
    if (!currentSessionId) {
      setRestored(true);
      return;
    }
    void (async (): Promise<void> => {
      try {
        const items = (await window.hermesAPI.getSessionMessages(
          currentSessionId,
        )) as DbHistoryItem[];
        if (items && items.length > 0) {
          setMessages(dbItemsToChatMessages(items));
        } else {
          // Session no longer exists in this profile's DB — clear
          // the stale ID so the user lands on a clean chat.
          setCurrentSessionId(null);
        }
      } catch {
        setCurrentSessionId(null);
      } finally {
        setRestored(true);
      }
    })();
  }, [restored, currentSessionId]);

  const runtimePins = useRuntimePins();
  const { pins } = runtimePins;
  const isNavActive = useCallback(
    (v: View): boolean => {
      if (v !== "runtime") return view === v;
      // Runtime owns the umbrella entry only when no pinned shortcut
      // points at the open capability.
      return (
        view === "runtime" ||
        (RUNTIME_VIEWS.has(view) &&
          !pins.some((pinned) => pinned === view))
      );
    },
    [pins, view],
  );

  const paneStyle = (target: View): React.CSSProperties => ({
    display: view === target ? "flex" : "none",
    flex: 1,
    flexDirection: "column",
    overflow: "hidden",
    // Flex children default to `min-width: auto`, which prevents the
    // pane (and any inner grid it owns) from shrinking below the
    // content's intrinsic width. Without this the content area
    // overflows the viewport on window resize and looks "too wide" /
    // off-center (#board-resize).
    minWidth: 0,
    minHeight: 0,
  });

  const goTo = useCallback((v: View) => {
    setVisitedViews((prev) => (prev.has(v) ? prev : new Set(prev).add(v)));
    setView(v);
  }, []);

  const openLegalModal = useCallback(() => {
    setShowLegalModal(true);
  }, []);

  const closeLegalModal = useCallback(() => {
    setShowLegalModal(false);
  }, []);

  useEffect(() => {
    if (!showLegalModal) return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setShowLegalModal(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showLegalModal]);

  const handleUseWorkspaceContext = useCallback(
    (draft: WorkspaceChatDraft) => {
      setWorkspaceDraft({
        nonce: `${Date.now()}`,
        text: draft.text,
        attachments: draft.attachments,
      });
      goTo("chat");
    },
    [goTo],
  );

  // Auto-update state
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const [updateState, setUpdateState] = useState<
    "available" | "downloading" | "ready" | "error" | null
  >(null);
  const [downloadPercent, setDownloadPercent] = useState(0);
  const [updateError, setUpdateError] = useState<string | null>(null);

  useEffect(() => {
    const cleanupAvailable = window.hermesAPI.onUpdateAvailable((info) => {
      setUpdateVersion(info.version);
      setUpdateState("available");
      setUpdateError(null);
      setDownloadPercent(0);
    });
    const cleanupProgress = window.hermesAPI.onUpdateDownloadProgress(
      (info) => {
        setDownloadPercent(info.percent);
      },
    );
    const cleanupDownloaded = window.hermesAPI.onUpdateDownloaded(() => {
      setUpdateState("ready");
      setUpdateError(null);
    });
    const cleanupError = window.hermesAPI.onUpdateError((message) => {
      setUpdateState("error");
      setUpdateError(message);
      setDownloadPercent(0);
    });
    return () => {
      cleanupAvailable();
      cleanupProgress();
      cleanupDownloaded();
      cleanupError();
    };
  }, []);

  async function handleUpdate(): Promise<void> {
    if (updateState === "available" || updateState === "error") {
      setUpdateError(null);
      setDownloadPercent(0);
      setUpdateState("downloading");
      try {
        const ok = await window.hermesAPI.downloadUpdate();
        if (!ok) setUpdateState("error");
      } catch (err) {
        setUpdateError(err instanceof Error ? err.message : String(err));
        setUpdateState("error");
      }
    } else if (updateState === "ready") {
      await window.hermesAPI.installUpdate();
    }
  }

  const handleNewChat = useCallback(() => {
    // Abort any in-flight chat before clearing
    window.hermesAPI.abortChat();
    setMessages([]);
    setCurrentSessionId(null);
    goTo("chat");
  }, [goTo]);

  // Sidebar history stays one click away without a peer Sessions destination.
  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const rows = await window.hermesAPI.listCachedSessions(5);
        if (!cancelled) setRecentSessions(Array.isArray(rows) ? rows : []);
      } catch {
        // Keep the previous list on transient IPC failure.
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [currentSessionId]);

  // Listen for menu IPC events (Cmd+N, Cmd+K from app menu)
  useEffect(() => {
    const cleanupNewChat = window.hermesAPI.onMenuNewChat(() => {
      handleNewChat();
    });
    const cleanupSearch = window.hermesAPI.onMenuSearchSessions(() => {
      goTo("sessions");
    });
    // Custom event dispatched by the Mcp screen whenever the user
    // toggles, adds, or removes a server. Keeps the sidebar badge
    // in sync without lifting state out of the Mcp screen.
    const onMcpChanged = (): void => {
      void refreshMcpCount();
    };
    window.addEventListener("mcp:changed", onMcpChanged);
    return () => {
      cleanupNewChat();
      cleanupSearch();
      window.removeEventListener("mcp:changed", onMcpChanged);
    };
  }, [handleNewChat, goTo, refreshMcpCount]);

  const handleSelectProfile = useCallback((name: string) => {
    setActiveProfile(name);
    setMessages([]);
    setCurrentSessionId(null);
  }, []);

  const handleResumeSession = useCallback(
    async (sessionId: string) => {
      const items = (await window.hermesAPI.getSessionMessages(
        sessionId,
      )) as DbHistoryItem[];
      setMessages(dbItemsToChatMessages(items));
      setCurrentSessionId(sessionId);
      goTo("chat");
    },
    [goTo],
  );

  const runtimeBadge =
    mcpCount && mcpCount.total > 0 ? `${mcpCount.enabled}/${mcpCount.total}` : undefined;
  const pinnedCards = pins
    .map((view) => RUNTIME_CARD_BY_VIEW.get(view))
    .filter((card) => card !== undefined);

  const sideNav = (
    <SideNav
      className="cc-sidenav"
      aria-label={t("navigation.primaryNav")}
      header={
        <SideNavHeading
          icon={
            <img
              src={cubecloudMark}
              className="cc-sidenav-mark"
              alt=""
              width={32}
              height={32}
            />
          }
          heading="Cubecloud"
          subheading="Cubecloud Foundry"
        />
      }
      footer={
        <div className="cc-sidenav-footer">
          {updateState && (
            <Button
              variant={updateState === "error" ? "destructive" : "primary"}
              size="sm"
              className="cc-update-btn"
              onClick={handleUpdate}
              isDisabled={updateState === "downloading"}
              tooltip={updateError ?? undefined}
              icon={<Download size={13} />}
              label={
                updateState === "available"
                  ? t("common.updateAvailable", { version: updateVersion })
                  : updateState === "downloading"
                    ? t("common.downloading", { percent: downloadPercent })
                    : updateState === "ready"
                      ? t("common.restartToUpdate")
                      : t("common.updateFailed")
              }
            />
          )}
          <button
            type="button"
            className="sidebar-licensing-link"
            onClick={openLegalModal}
            aria-label={t("common.legal.openPanel")}
            title={t("common.legal.openPanel")}
          >
            <LicensingIcon size={13} />
            {t("common.legal.licensingLink")}
          </button>
        </div>
      }
    >
      {NAV_ITEMS.map(({ view: v, icon: Icon, labelKey }) => (
        <SideNavItem
          key={v}
          label={t(labelKey)}
          icon={Icon}
          isSelected={isNavActive(v)}
          onClick={() => goTo(v)}
          data-testid={`nav-${v}`}
          endContent={
            v === "runtime" && runtimeBadge ? (
              <Badge variant="neutral" label={runtimeBadge} />
            ) : undefined
          }
        />
      ))}
      <div className="cc-sidenav-history" data-testid="side-session-history">
        <button
          type="button"
          className={`cc-sidenav-history-head ${view === "sessions" ? "active" : ""}`}
          onClick={() => goTo("sessions")}
          data-testid="nav-sessions"
          aria-label={t("sessions.title")}
        >
          <span>{t("sessions.title")}</span>
          <span className="cc-sidenav-history-count">
            {recentSessions.length}
          </span>
        </button>
        {recentSessions.length === 0 ? (
          <p className="cc-sidenav-history-empty">{t("sessions.empty")}</p>
        ) : (
          <ul className="cc-sidenav-history-list">
            {recentSessions.map((session) => (
              <li key={session.id}>
                <button
                  type="button"
                  className={`cc-sidenav-session ${currentSessionId === session.id ? "active" : ""}`}
                  onClick={() => void handleResumeSession(session.id)}
                  title={session.title}
                >
                  {session.title || t("sessions.newConversation")}
                </button>
              </li>
            ))}
          </ul>
        )}
        {approvals.pendingCount > 0 && (
          <button
            type="button"
            className="cc-sidenav-approvals"
            onClick={() => {
              setApprovalRequest((n) => n + 1);
              goTo("chat");
            }}
            data-testid="nav-approvals"
          >
            {t("navigation.approvals")} · {approvals.pendingCount}
          </button>
        )}
      </div>
      {pinnedCards.length > 0 && (
        <div className="cc-sidenav-pins" role="group" aria-label={t("runtime.pinned")}>
          {pinnedCards.map((card) => (
            <SideNavItem
              key={card.view}
              label={t(`runtime.${card.titleKey}`)}
              icon={card.icon}
              isSelected={view === card.view}
              onClick={() => goTo(card.view)}
              data-testid={`nav-pin-${card.view}`}
            />
          ))}
        </div>
      )}
    </SideNav>
  );

  return (
    <AppShell variant="section" className="cc-shell" sideNav={sideNav} contentPadding={0}>
      <main className="content">
        <Suspense fallback={<div className="cc-pane-loading" aria-busy="true" />}>
        {verifyWarning && onReinstall && onDismissVerifyWarning && (
          <VerifyWarningBanner
            onReinstall={onReinstall}
            onDismiss={onDismissVerifyWarning}
          />
        )}
        <div data-pane="chat" style={paneStyle("chat")}>
          <Chat
            messages={messages}
            setMessages={setMessages}
            sessionId={currentSessionId}
            sessionTitle={
              recentSessions.find((session) => session.id === currentSessionId)
                ?.title ?? null
            }
            profile={activeProfile}
            approvalEntries={approvals.entries}
            pendingApprovals={approvals.pendingCount}
            onRefreshApprovals={approvals.refresh}
            openApprovalRequest={approvalRequest}
            composerPrefill={workspaceDraft}
            onNewChat={handleNewChat}
          />
        </div>

        {visitedViews.has("sessions") && (
          <div data-pane="sessions" style={paneStyle("sessions")}>
            <Sessions
              onResumeSession={handleResumeSession}
              onNewChat={handleNewChat}
              currentSessionId={currentSessionId}
              visible={view === "sessions"}
            />
          </div>
        )}

        {visitedViews.has("agents") && (
          <div data-pane="agents" style={paneStyle("agents")}>
            <Agents
              activeProfile={activeProfile}
              onSelectProfile={handleSelectProfile}
              onChatWith={(name: string) => {
                handleSelectProfile(name);
                goTo("chat");
              }}
            />
          </div>
        )}


        {visitedViews.has("models") && (
          <div data-pane="models" style={paneStyle("models")}>
            <Models visible={view === "models"} />
          </div>
        )}

        {visitedViews.has("providers") && (
          <div data-pane="providers" style={paneStyle("providers")}>
            <Providers profile={activeProfile} visible={view === "providers"} />
          </div>
        )}

        {visitedViews.has("skills") && (
          <div data-pane="skills" style={paneStyle("skills")}>
            <Skills profile={activeProfile} />
          </div>
        )}

        {visitedViews.has("memory") && (
          <div data-pane="memory" style={paneStyle("memory")}>
            <Memory profile={activeProfile} />
          </div>
        )}

        {visitedViews.has("tools") && (
          <div data-pane="tools" style={paneStyle("tools")}>
            <Tools profile={activeProfile} />
          </div>
        )}




        {visitedViews.has("plans") && (
          <div data-pane="plans" style={paneStyle("plans")}>
            <Plans visible={view === "plans"} profile={activeProfile} />
          </div>
        )}

        {visitedViews.has("runtime") && (
          <div data-pane="runtime" style={paneStyle("runtime")}>
            <RuntimeHub onNavigate={(dest) => goTo(dest)} pins={runtimePins} />
          </div>
        )}





        {visitedViews.has("workspace") && (
          <div data-pane="workspace" style={paneStyle("workspace")}>
            <Workspace onOpenInChat={handleUseWorkspaceContext} />
          </div>
        )}

        {visitedViews.has("workspaceConsole") && (
          <div data-pane="workspaceConsole" style={paneStyle("workspaceConsole")}>
            <WorkspaceConsole />
          </div>
        )}

        {visitedViews.has("schedules") && (
          <div data-pane="schedules" style={paneStyle("schedules")}>
            <Schedules profile={activeProfile} />
          </div>
        )}

        {visitedViews.has("soul") && (
          <div data-pane="soul" style={paneStyle("soul")}>
            <Soul profile={activeProfile} />
          </div>
        )}

        {visitedViews.has("codegraph") && (
          <div data-pane="codegraph" style={paneStyle("codegraph")}>
            <CodeGraph visible={view === "codegraph"} />
          </div>
        )}

        {visitedViews.has("everos") && (
          <div data-pane="everos" style={paneStyle("everos")}>
            <EverOS visible={view === "everos"} />
          </div>
        )}

        {visitedViews.has("headroom") && (
          <div data-pane="headroom" style={paneStyle("headroom")}>
            <Headroom visible={view === "headroom"} />
          </div>
        )}

        {visitedViews.has("xerj") && (
          <div data-pane="xerj" style={paneStyle("xerj")}>
            <Xerj onOpenMcp={() => goTo("mcp")} />
          </div>
        )}

        {visitedViews.has("openviking") && (
          <div data-pane="openviking" style={paneStyle("openviking")}>
            <OpenViking onOpenIntegrations={() => goTo("workspaceConsole")} />
          </div>
        )}

        {visitedViews.has("foundry") && (
          <div data-pane="foundry" style={paneStyle("foundry")}>
            <Foundry />
          </div>
        )}

        {visitedViews.has("swarm") && (
          <div data-pane="swarm" style={paneStyle("swarm")}>
            <Swarm />
          </div>
        )}

        {visitedViews.has("knowledge") && (
          <div data-pane="knowledge" style={paneStyle("knowledge")}>
            <Knowledge />
          </div>
        )}

        {visitedViews.has("gateway") && (
          <div data-pane="gateway" style={paneStyle("gateway")}>
            <Gateway profile={activeProfile} />
          </div>
        )}

        {visitedViews.has("mcp") && (
          <div data-pane="mcp" style={paneStyle("mcp")}>
            <Mcp profile={activeProfile} />
          </div>
        )}



        {visitedViews.has("settings") && (
          <div data-pane="settings" style={paneStyle("settings")}>
            <Settings profile={activeProfile} />
          </div>
        )}
        </Suspense>

        {showLegalModal && (
          <Dialog
            isOpen
            onOpenChange={(open) => {
              if (!open) closeLegalModal();
            }}
            purpose="info"
            width="min(92vw, 720px)"
          >
            <AstryxLayout
              header={
                <DialogHeader
                  title={t("navigation.legalModalTitle")}
                  subtitle={t("navigation.legalModalSubtitle")}
                  onOpenChange={(open) => {
                    if (!open) closeLegalModal();
                  }}
                />
              }
              content={
                <LayoutContent isScrollable>
                  <div className="legal-modal-callout">
                    {t("navigation.legalCallout")}
                  </div>

                  <section className="legal-modal-section">
                    <h3>{t("navigation.legalCurrentStatus")}</h3>
                    <ul className="legal-modal-list">
                      {LEGAL_STATUS_POINTS.map((item, i) => (
                        <li key={item}>
                          {t(`navigation.legalStatusPoints.${i}`, {
                            defaultValue: item,
                          })}
                        </li>
                      ))}
                    </ul>
                  </section>

                  <section className="legal-modal-section">
                    <h3>{t("navigation.legalReplacementTrack")}</h3>
                    <ul className="legal-modal-list">
                      {LEGAL_REPLACEMENT_TRACK.map((item, i) => (
                        <li key={item}>
                          {t(`navigation.legalReplacementSteps.${i}`, {
                            defaultValue: item,
                          })}
                        </li>
                      ))}
                    </ul>
                  </section>

                  <section className="legal-modal-section">
                    <h3>{t("navigation.legalWorkingDocuments")}</h3>
                    <ul className="legal-modal-docs">
                      {LEGAL_WORKING_DOCS.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </section>
                </LayoutContent>
              }
              footer={
                <LayoutFooter hasDivider>
                  <Button
                    variant="secondary"
                    size="sm"
                    label="Close"
                    onClick={closeLegalModal}
                  />
                </LayoutFooter>
              }
            />
          </Dialog>
        )}
      </main>
    </AppShell>
  );
}

export default Layout;

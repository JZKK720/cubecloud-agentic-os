import { useEffect, useMemo, useState } from "react";
import {
  Button,
  Heading,
  Text,
  HStack,
  VStack,
  StatusDot,
  Skeleton,
} from "@astryxdesign/core";
import {
  ArrowRight,
  ChatBubble,
  Clock,
  Plans,
  Send,
} from "../../assets/icons";
import { useI18n } from "../../components/useI18n";

export type HomeDestination =
  | "chat"
  | "sessions"
  | "plans"
  | "settings";

interface HomeProps {
  onNavigate: (dest: HomeDestination) => void;
  /**
   * Start a new chat, optionally pre-filled with the user's draft. The
   * parent owns the actual navigation and message state; Home never
   * touches chat state directly.
   */
  onStartChat: (text: string) => void;
  /** Open a cached session straight into the chat pane. */
  onResumeSession?: (sessionId: string) => void;
}

interface RuntimeInfo {
  connected: boolean;
  endpoint: string | null;
  mode: "local" | "remote" | "ssh" | "unknown";
}

interface CachedSession {
  id: string;
  title: string;
  startedAt: number;
  source: string;
  messageCount: number;
  model: string;
}

function useRuntimeProbe(): [RuntimeInfo | null, boolean] {
  const [info, setInfo] = useState<RuntimeInfo | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const config = await window.hermesAPI
          .getConnectionConfig()
          .catch(() => null);
        const mode = config?.mode ?? "unknown";
        if (mode === "local") {
          // Local gateway status only reflects the gateway this app owns;
          // a user-run local Hermes reports false. Treat local as reachable.
          if (!cancelled) {
            setInfo({ connected: true, endpoint: null, mode });
            setLoading(false);
          }
          return;
        }
        const connected = await window.hermesAPI.gatewayStatus();
        if (cancelled) return;
        setInfo({
          connected: Boolean(connected),
          endpoint: config?.remoteUrl?.trim() ? config.remoteUrl.trim() : null,
          mode,
        });
      } catch {
        if (!cancelled)
          setInfo({ connected: false, endpoint: null, mode: "unknown" });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return [info, loading];
}

function useRecentSessions(limit = 4): {
  sessions: CachedSession[];
  loading: boolean;
} {
  const [sessions, setSessions] = useState<CachedSession[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rows = await window.hermesAPI.listCachedSessions(limit);
        if (!cancelled) {
          setSessions(Array.isArray(rows) ? rows.slice(0, limit) : []);
        }
      } catch {
        if (!cancelled) setSessions([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [limit]);
  return { sessions, loading };
}

function usePendingApprovals(): number {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const poll = async (): Promise<void> => {
      try {
        const entries = await window.hermesAPI.approvalList(false);
        if (!cancelled) setCount(Array.isArray(entries) ? entries.length : 0);
      } catch {
        if (!cancelled) setCount(0);
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);
  return count ?? 0;
}

function formatStarted(ts: number, locale: string): string {
  const d = new Date(ts * 1000);
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  const time = d.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (sameDay) return time;
  const date = d.toLocaleDateString(locale, {
    month: "numeric",
    day: "numeric",
  });
  return `${date} ${time}`;
}

function sessionLabel(session: CachedSession): string {
  const t = session.title?.trim();
  if (t) return t;
  const firstLine = session.source?.trim();
  return firstLine || `#${session.id.slice(-6)}`;
}

export default function Home({
  onNavigate,
  onStartChat,
  onResumeSession,
}: HomeProps): React.JSX.Element {
  const { t, locale } = useI18n();
  const [runtime, runtimeLoading] = useRuntimeProbe();
  const { sessions, loading: sessionsLoading } = useRecentSessions(4);
  const pendingApprovals = usePendingApprovals();
  const [draft, setDraft] = useState("");

  const runtimeReady = runtime?.connected === true;

  const statusDot = useMemo(() => {
    if (runtimeLoading || !runtime) return "neutral" as const;
    return runtime.connected ? ("success" as const) : ("error" as const);
  }, [runtime, runtimeLoading]);

  const runtimeLabel = runtimeLoading
    ? t("home.checkingRuntime")
    : runtimeReady
      ? t("home.runtimeOkTitle")
      : t("home.runtimeOfflineTitle");

  const runtimeDetail = runtimeLoading
    ? undefined
    : runtime?.mode === "remote" || runtime?.mode === "ssh"
      ? runtime.endpoint
        ? t("home.runtimeDetailRemote", { url: runtime.endpoint })
        : t("home.runtimeDetailDown")
      : runtime?.mode === "local"
        ? t("home.runtimeDetailLocal")
        : t("home.runtimeDetailDown");

  const submitDraft = (): void => {
    onStartChat(draft);
    setDraft("");
  };

  const onDraftKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitDraft();
    }
  };

  return (
    <div className="home home--redesign">
      <a className="home-skip" href="#home-composer-input">
        {t("navigation.home")}
      </a>
      <div className="home-grid">
        {/* Command deck — the primary action for this screen. */}
        <section className="home-deck" aria-labelledby="home-deck-title">
          <div className="home-deck-head">
            <div className="home-deck-heading">
              <Heading level={1} type="display-2" id="home-deck-title">
                {t("home.title")}
              </Heading>
              <Text type="supporting" color="secondary">
                {t("home.subtitle")}
              </Text>
            </div>
            <div className="home-runtime" data-testid="home-runtime">
              {runtimeLoading ? (
                <Skeleton height={20} width={180} />
              ) : (
                <HStack gap={2} align="center">
                  <StatusDot variant={statusDot} label={runtimeLabel} />
                  <VStack gap={0}>
                    <Text type="body" weight="medium" display="block">
                      {runtimeLabel}
                    </Text>
                    {runtimeDetail ? (
                      <Text type="supporting" color="secondary" display="block" maxLines={1}>
                        {runtimeDetail}
                      </Text>
                    ) : null}
                  </VStack>
                </HStack>
              )}
            </div>
          </div>

          <form
            className="home-composer"
            onSubmit={(e) => {
              e.preventDefault();
              submitDraft();
            }}
          >
            <label htmlFor="home-composer-input" className="home-composer-label">
              {t("home.newChatTitle")}
            </label>
            <textarea
              id="home-composer-input"
              className="home-composer-input"
              rows={3}
              value={draft}
              placeholder={t("home.composerPlaceholder")}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onDraftKeyDown}
              aria-describedby="home-composer-hint"
            />
            <div className="home-composer-foot">
              <span id="home-composer-hint" className="home-composer-hint">
                {t("home.composerHint")}
              </span>
              <Button
                type="submit"
                variant="primary"
                label={t("home.composerSend")}
                icon={<Send size={16} />}
                className="home-composer-send"
              />
            </div>
          </form>

          <div className="home-deck-actions">
            <button
              type="button"
              className="home-chip"
              onClick={() => onStartChat("")}
            >
              <ChatBubble size={16} aria-hidden="true" />
              {t("home.newChatAction")}
            </button>
            <button
              type="button"
              className="home-chip"
              onClick={() => onNavigate("sessions")}
            >
              <Clock size={16} aria-hidden="true" />
              {t("home.openSessions")}
            </button>
            <button
              type="button"
              className="home-chip"
              onClick={() => onNavigate("plans")}
            >
              <Plans size={16} aria-hidden="true" />
              {t("home.approvalsAction")}
              {pendingApprovals > 0 ? (
                <span className="home-chip-badge" aria-label="">
                  {pendingApprovals}
                </span>
              ) : null}
            </button>
          </div>

          {pendingApprovals > 0 ? (
            <button
              type="button"
              className="home-approvals"
              onClick={() => onNavigate("plans")}
            >
              <Plans size={16} aria-hidden="true" />
              <span className="home-approvals-body">
                <span className="home-approvals-title">
                  {t("home.approvalPendingTitle")}
                </span>
                <span className="home-approvals-sub">
                  {t("home.approvalPendingBody", { count: pendingApprovals })}
                </span>
              </span>
              <span className="home-approvals-action">
                {t("home.approvalPendingAction")}
                <ArrowRight size={14} aria-hidden="true" />
              </span>
            </button>
          ) : null}
        </section>

        {/* Recent sessions rail. */}
        <aside className="home-rail" aria-labelledby="home-recent-title">
          <div className="home-rail-head">
            <h2 id="home-recent-title" className="home-rail-title">
              {t("home.recentTitle")}
            </h2>
            <button
              type="button"
              className="home-rail-all"
              onClick={() => onNavigate("sessions")}
            >
              {t("home.openSessions")}
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
          {sessionsLoading ? (
            <div className="home-rail-list" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="home-recent-skeleton">
                  <Skeleton width="100%" height={18} />
                  <Skeleton width="60%" height={12} />
                </div>
              ))}
            </div>
          ) : sessions.length === 0 ? (
            <div className="home-rail-empty">
              <Clock size={18} aria-hidden="true" />
              <p className="home-rail-empty-title">{t("home.recentEmpty")}</p>
              <p className="home-rail-empty-hint">{t("home.recentEmptyHint")}</p>
            </div>
          ) : (
            <ul className="home-rail-list">
              {sessions.map((session) => (
                <li key={session.id}>
                  <button
                    type="button"
                    className="home-recent"
                    onClick={() =>
                      onResumeSession
                        ? onResumeSession(session.id)
                        : onNavigate("sessions")
                    }
                    title={sessionLabel(session)}
                  >
                    <span className="home-recent-title">
                      {sessionLabel(session)}
                    </span>
                    <span className="home-recent-meta">
                      {formatStarted(session.startedAt, locale)}
                      {session.messageCount > 0
                        ? ` · ${session.messageCount} ${t("sessions.messages")}`
                        : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            className="home-rail-setup"
            onClick={() => onNavigate("settings")}
          >
            <VStack gap={1} align="start">
              <Text type="label">{t("home.guidedTitle")}</Text>
              <Text type="supporting" color="secondary">
                {t("home.guidedBody")}
              </Text>
            </VStack>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </aside>
      </div>
    </div>
  );
}

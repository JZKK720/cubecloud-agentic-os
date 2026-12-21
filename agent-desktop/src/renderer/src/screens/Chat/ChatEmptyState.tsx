// ChatEmptyState.tsx — the Foundry operator assistant's home surface.
//
// Chat is the operator assistant for the console: it configures, tunes and
// drives the Foundry (runtime lanes, workspaces, plans, swarm subagents, MCP
// servers, approvals). It is deliberately NOT a general chat room — the
// harness lanes (Hermes, Raven, cubecloud-agent, DeepSeek) already carry the
// general chat purposes. The empty state therefore shows two things the
// generic "how can I help you" surface never showed:
//
//   1. A live posture line read from the console's own IPC surfaces, so the
//      operator sees what the assistant is working with.
//   2. Starting points that name real control-plane surfaces (see
//      operatorBrief.tsx) and drop the matching operator prompt into the
//      composer.

import { memo, useEffect, useState } from "react";
import cubecloudMark from "../../assets/cubecloud-mark.svg";
import { useI18n } from "../../components/useI18n";
import { OPERATOR_BRIEFS } from "./operatorBrief";
import {
  EMPTY_OPERATOR_POSTURE,
  loadOperatorPosture,
  type OperatorPosture,
} from "./operatorPosture";

interface ChatEmptyStateProps {
  /** Called with the prompt to place in the composer. */
  onSelectSuggestion: (text: string) => void;
  /** Active profile, forwarded to the posture readers. */
  profile?: string;
}

export const ChatEmptyState = memo(function ChatEmptyState({
  onSelectSuggestion,
  profile,
}: ChatEmptyStateProps): React.JSX.Element {
  const { t } = useI18n();
  const [posture, setPosture] = useState<OperatorPosture>(
    EMPTY_OPERATOR_POSTURE,
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = await loadOperatorPosture(profile);
      if (!cancelled) setPosture(next);
    })();
    return (): void => {
      cancelled = true;
    };
  }, [profile]);

  const postureLine = posture.loaded
    ? t("chat.operatorPosture", {
        runtimes: posture.runtimesReady,
        runtimesTotal: posture.runtimesTotal,
        plans: posture.plansActive,
        swarm: posture.swarmActive,
        mcp: posture.mcpEnabled,
        approvals: posture.approvalsPending,
      })
    : null;

  return (
    <div className="chat-empty chat-operator-empty">
      <div className="chat-empty-icon">
        <img src={cubecloudMark} width={64} height={64} alt="Cubecloud" />
      </div>
      <div className="chat-empty-text">{t("chat.operatorTitle")}</div>
      <div className="chat-empty-hint">{t("chat.operatorHint")}</div>
      {postureLine && (
        <div
          className="chat-operator-posture"
          data-testid="chat-operator-posture"
        >
          {postureLine}
        </div>
      )}
      <div className="chat-empty-suggestions">
        {OPERATOR_BRIEFS.map(({ id, icon: Icon, labelKey, promptKey }) => (
          <button
            key={id}
            className="chat-suggestion"
            onClick={() => onSelectSuggestion(t(promptKey))}
          >
            <Icon size={16} />
            {t(labelKey)}
          </button>
        ))}
      </div>
    </div>
  );
});

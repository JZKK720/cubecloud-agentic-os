import { memo, useMemo, useState, useRef, useCallback } from "react";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Volume2 } from "lucide-react";
import cubecloudMark from "../../assets/cubecloud-mark.svg";
import { AgentMarkdown } from "../../components/AgentMarkdown";
import { AttachmentChip } from "../../components/AttachmentChip";
import { MediaSegmentView } from "../../components/MediaImage";
import { useI18n } from "../../components/useI18n";
import { parseMediaTokens } from "./mediaUtils";
import type { Attachment, ChatBubbleMessage, ChatMessage } from "./types";

export const APPROVAL_RE =
  /⚠️.*dangerous|requires? (your )?approval|\/approve.*\/deny|do you want (me )?to (proceed|continue|run|execute)/i;

function isChatBubbleMessage(msg: ChatMessage): msg is ChatBubbleMessage {
  return (
    msg.kind === "user" ||
    msg.kind === "assistant" ||
    (!msg.kind && (msg.role === "user" || msg.role === "agent"))
  );
}

export const HermesAvatar = memo(function HermesAvatar({
  size = 30,
}: {
  size?: number;
}): React.JSX.Element {
  return (
    <div className="chat-avatar chat-avatar-agent">
      <img src={cubecloudMark} width={size} height={size} alt="Cubecloud" />
    </div>
  );
});

interface MessageRowProps {
  msg: ChatMessage;
  isLast: boolean;
  isLoading: boolean;
  onApprove: () => void;
  onDeny: () => void;
}

export const MessageRow = memo(function MessageRow({
  msg,
  isLast,
  isLoading,
  onApprove,
  onDeny,
}: MessageRowProps): React.JSX.Element {
  const { t } = useI18n();
  const [previewAttachment, setPreviewAttachment] = useState<Attachment | null>(
    null,
  );

  // ── TTS playback state ────────────────────────────────
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [ttsLoading, setTtsLoading] = useState(false);
  // Why the last "Speak aloud" attempt produced no audio. Without this a
  // missing provider or an unreachable endpoint looked like a dead button:
  // the handler swallowed the failure and the icon never changed.
  const [ttsError, setTtsError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const handleSpeak = useCallback(async () => {
    if (isSpeaking) {
      // Stop playback.
      audioRef.current?.pause();
      audioRef.current = null;
      setIsSpeaking(false);
      return;
    }
    // Only bubble messages (user/agent) have content.
    if (!isChatBubbleMessage(msg)) return;
    const content = (msg as ChatBubbleMessage).content;
    if (!content?.trim()) return;
    setTtsLoading(true);
    setTtsError(null);
    try {
      const result = await window.hermesAPI.voiceSynthesize(
        content.slice(0, 4096),
      );
      if (result.success && result.audio) {
        // `audio` is a Uint8Array from the shim. Older/other transports have
        // delivered the raw Node Buffer shape ({type:"Buffer",data:[...]}),
        // and `new Uint8Array(that)` silently yields length 0 — valid MP3 that
        // never plays. Accept both.
        const raw = result.audio as unknown;
        const bytes =
          raw instanceof Uint8Array
            ? raw
            : Array.isArray((raw as { data?: unknown })?.data)
              ? new Uint8Array((raw as { data: number[] }).data)
              : null;
        if (!bytes || bytes.length === 0) {
          setTtsError(t("chat.speechUnavailable"));
          return;
        }
        const blob = new Blob([new Uint8Array(bytes)], {
          type: "audio/mp3",
        });
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.onended = () => {
          setIsSpeaking(false);
          URL.revokeObjectURL(url);
        };
        audio.onerror = () => {
          setIsSpeaking(false);
          setTtsError(t("chat.speechUnavailable"));
          URL.revokeObjectURL(url);
        };
        audioRef.current = audio;
        await audio.play();
        setIsSpeaking(true);
      } else {
        // The provider answered, but with a reason rather than audio. Show it:
        // "configure a key" and "endpoint unreachable" are actionable, and
        // silence is indistinguishable from a broken button.
        setTtsError(result.error ?? t("chat.speechUnavailable"));
      }
    } catch (err) {
      setTtsError((err as Error).message || t("chat.speechUnavailable"));
    } finally {
      setTtsLoading(false);
    }
  }, [isChatBubbleMessage(msg) ? (msg as ChatBubbleMessage).content : null, isSpeaking]);

  // MessageRow is wrapped in memo() but still re-renders on any prop change
  // (e.g. isLoading toggling at the end of a stream), and `parseMediaTokens`
  // runs a full regex pipeline. Cache the result against the message content
  // so a long conversation doesn't reparse every row on every render.
  // Only agent bubbles need media parsing — user bubbles render content
  // verbatim — so this is gated on the role to skip the work entirely for
  // user rows. (Follow-up item from PR #303 review.)
  const bubbleContent = isChatBubbleMessage(msg)
    ? (msg as ChatBubbleMessage).content
    : null;
  const segments = useMemo(
    () =>
      msg.role === "agent" && bubbleContent
        ? parseMediaTokens(bubbleContent)
        : null,
    [msg.role, bubbleContent],
  );

  // Only chat bubble messages have content/attachments
  if (!isChatBubbleMessage(msg)) {
    return (
      <div className={`chat-message chat-message-${msg.role}`}>
        <HermesAvatar />
        <div className={`chat-bubble chat-bubble-${msg.role}`}>
          {/* Reasoning/tool messages handled separately */}
        </div>
      </div>
    );
  }

  const showApprovalBar =
    msg.role === "agent" &&
    !isLoading &&
    isLast &&
    APPROVAL_RE.test(msg.content);
  const hasAttachments = !!msg.attachments && msg.attachments.length > 0;

  return (
    <div className={`chat-message chat-message-${msg.role}`}>
      {msg.role === "user" ? (
        <div className="chat-avatar chat-avatar-user">U</div>
      ) : (
        <HermesAvatar />
      )}
      <div className={`chat-bubble chat-bubble-${msg.role}`}>
        {hasAttachments && (
          <div className="chat-message-attachments">
            {msg.attachments!.map((att) => (
              <AttachmentChip
                key={att.id}
                attachment={att}
                onPreview={(a) => a.kind === "image" && setPreviewAttachment(a)}
              />
            ))}
          </div>
        )}
        {msg.content &&
          (msg.role === "agent" && segments
            ? segments.map((segment) =>
                segment.type === "text" ? (
                  segment.value.trim() ? (
                    // Keyed on the segment's character offset rather than its
                    // array index — a MEDIA: token appearing mid-stream shifts
                    // every subsequent index, which would otherwise re-mount
                    // each downstream MediaSegmentView and re-fire its
                    // `mediaFileExists` probe.
                    <AgentMarkdown key={`t-${segment.start}`}>
                      {segment.value}
                    </AgentMarkdown>
                  ) : null
                ) : (
                  <MediaSegmentView
                    key={`m-${segment.start}`}
                    token={segment.token}
                    raw={segment.raw}
                    source={segment.source}
                  />
                ),
              )
            : msg.content)}
      </div>
      {showApprovalBar && (
        <div className="chat-approval-bar">
          <button
            className="chat-approval-btn chat-approve"
            onClick={onApprove}
          >
            {t("chat.approve")}
          </button>
          <button className="chat-approval-btn chat-deny" onClick={onDeny}>
            {t("chat.deny")}
          </button>
        </div>
      )}
      {msg.role === "agent" && isChatBubbleMessage(msg) && (msg as ChatBubbleMessage).content?.trim() && (
        <button
          className={`chat-tts-btn ${isSpeaking ? "speaking" : ""} ${ttsLoading ? "loading" : ""}`}
          onClick={handleSpeak}
          disabled={ttsLoading}
          title={
            isSpeaking
              ? t("chat.stopSpeaking")
              : ttsLoading
                ? t("chat.generatingSpeech")
                : t("chat.speakAloud")
          }
          aria-label={t("chat.speakAloud")}
          type="button"
        >
          {ttsLoading ? (
            <span className="voice-spinner" />
          ) : (
            <Volume2 size={14} />
          )}
        </button>
      )}
      {ttsError && (
        <span className="chat-tts-error" role="status" title={ttsError}>
          {ttsError}
        </span>
      )}
      {previewAttachment && previewAttachment.dataUrl && (
        <Dialog
          isOpen
          onOpenChange={(open) => {
            if (!open) setPreviewAttachment(null);
          }}
          purpose="info"
          width="min(92vw, 1100px)"
          padding={0}
          aria-label={previewAttachment.name}
        >
          <div className="cc-image-preview">
            <img
              src={previewAttachment.dataUrl}
              alt={previewAttachment.name}
              className="chat-image-preview-image"
            />
          </div>
        </Dialog>
      )}
    </div>
  );
});

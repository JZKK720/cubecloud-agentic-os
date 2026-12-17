import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatInput } from "./ChatInput";
import { MessageRow } from "./MessageRow";

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string) =>
      ({
        "chat.voiceInput": "Voice input",
        "chat.voiceCloud": "Record voice input",
        "chat.voiceRecording": "Stop voice recording",
        "chat.voiceTranscribing": "Transcribing voice input",
        "chat.speakAloud": "Speak aloud",
        "chat.stopSpeaking": "Stop speaking",
        "chat.typeMessage": "Message",
        "chat.attach": "Attach",
        "chat.send": "Send",
      })[key] ?? key,
  }),
}));

vi.mock("../../components/AgentMarkdown", () => ({
  AgentMarkdown: ({ children }: { children: string }) => <>{children}</>,
}));

vi.mock("../../components/AttachmentChip", () => ({
  AttachmentChip: () => null,
}));

vi.mock("../../components/MediaImage", () => ({
  MediaSegmentView: () => null,
}));

vi.mock("@astryxdesign/core/Dialog", () => ({
  Dialog: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

const voiceTranscribe = vi.fn();
const voiceSynthesize = vi.fn();

class FakeMediaRecorder {
  static latest: FakeMediaRecorder | null = null;
  state: RecordingState = "inactive";
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onstop: ((event: Event) => void) | null = null;

  constructor(stream: MediaStream) {
    void stream;
    FakeMediaRecorder.latest = this;
  }

  start(): void {
    this.state = "recording";
    this.ondataavailable?.({
      data: new Blob([Uint8Array.from([0, 1, 2, 127, 128, 255])]),
    } as BlobEvent);
  }

  stop(): void {
    this.state = "inactive";
    this.onstop?.(new Event("stop"));
  }
}

class FakeAudio {
  static latest: FakeAudio | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  play = vi.fn(async () => {});
  pause = vi.fn();

  constructor(public readonly src: string) {
    FakeAudio.latest = this;
  }
}

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result as ArrayBuffer));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsArrayBuffer(blob);
  });
}

beforeEach(() => {
  voiceTranscribe.mockReset();
  voiceSynthesize.mockReset();
  FakeMediaRecorder.latest = null;
  FakeAudio.latest = null;

  voiceTranscribe.mockResolvedValue({
    success: true,
    text: "transcribed words",
    error: null,
    provider: "groq",
  });
  voiceSynthesize.mockResolvedValue({
    success: true,
    audio: Uint8Array.from([4, 5, 6]),
    error: null,
  });

  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      handyDetect: vi.fn().mockResolvedValue(false),
      voiceTranscribe,
      voiceSynthesize,
    },
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: vi.fn() }],
      }),
    },
  });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:voice"),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });

  if (typeof Blob.prototype.arrayBuffer !== "function") {
    Object.defineProperty(Blob.prototype, "arrayBuffer", {
      configurable: true,
      value: function arrayBuffer(this: Blob): Promise<ArrayBuffer> {
        return readBlob(this);
      },
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Chat voice binary integrity", () => {
  it("passes STT recording bytes as Uint8Array without browser Buffer use", async () => {
    render(
      <ChatInput
        isLoading={false}
        hasSession
        onSubmit={vi.fn()}
        onQuickAsk={vi.fn()}
        onAbort={vi.fn()}
      />,
    );

    const mic = screen.getByRole("button", { name: "Voice input" });
    fireEvent.click(mic);
    await waitFor(() => expect(FakeMediaRecorder.latest).not.toBeNull());
    await waitFor(() => expect(mic).toHaveAttribute("title", "Stop voice recording"));
    fireEvent.click(mic);

    await waitFor(() => expect(voiceTranscribe).toHaveBeenCalledOnce());
    const bytes = voiceTranscribe.mock.calls[0]?.[0] as Uint8Array;
    expect(Object.getPrototypeOf(bytes)).toBe(Uint8Array.prototype);
    expect(Array.from(bytes)).toEqual([0, 1, 2, 127, 128, 255]);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(screen.getByRole("textbox")).toHaveValue("transcribed words");
    expect(
      readFileSync(join(__dirname, "ChatInput.tsx"), "utf8"),
    ).not.toContain("Buffer.from");
  });

  it("plays tag-decoded Uint8Array TTS audio without a browser Buffer", async () => {
    const createObjectUrl = vi.mocked(URL.createObjectURL);
    render(
      <MessageRow
        msg={{
          id: "agent-1",
          role: "agent",
          content: "Audio reply",
        }}
        isLast
        isLoading={false}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Speak aloud" }));

    await waitFor(() => expect(FakeAudio.latest).not.toBeNull());
    const blob = createObjectUrl.mock.calls[0]?.[0] as Blob;
    expect(Array.from(new Uint8Array(await readBlob(blob)))).toEqual([4, 5, 6]);
    expect(FakeAudio.latest?.play).toHaveBeenCalledOnce();
  });
});

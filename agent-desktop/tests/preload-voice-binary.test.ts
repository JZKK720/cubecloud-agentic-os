import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  exposeInMainWorld: vi.fn(),
}));

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: electronMocks.exposeInMainWorld,
  },
  ipcRenderer: {
    invoke: electronMocks.invoke,
    send: vi.fn(),
    on: vi.fn(),
  },
  webUtils: {
    getPathForFile: vi.fn(),
  },
}));

type VoiceApi = {
  voiceTranscribe(audio: Uint8Array | ArrayBuffer): Promise<unknown>;
  voiceSynthesize(text: string): Promise<{
    success: boolean;
    audio: Uint8Array | null;
    error: string | null;
  }>;
};

beforeAll(async () => {
  await import("../src/preload/index");
});

beforeEach(() => {
  electronMocks.invoke.mockReset();
});

function voiceApi(): VoiceApi {
  return (window as typeof window & { hermesAPI: VoiceApi }).hermesAPI;
}

describe("desktop preload voice binary compatibility", () => {
  it("passes legacy Buffer STT input through unchanged", async () => {
    const audio = Buffer.from([1, 2, 3]);
    electronMocks.invoke.mockResolvedValue({
      success: true,
      text: "ok",
      error: null,
      provider: "groq",
    });

    await voiceApi().voiceTranscribe(audio);

    expect(electronMocks.invoke).toHaveBeenCalledWith(
      "voice-transcribe",
      audio,
    );
    expect(electronMocks.invoke.mock.calls[0]?.[1]).toBe(audio);
  });

  it("converts browser Uint8Array STT input to a main-process Buffer", async () => {
    const audio = Uint8Array.from([4, 5, 6]);
    electronMocks.invoke.mockResolvedValue({
      success: true,
      text: "ok",
      error: null,
      provider: "groq",
    });

    await voiceApi().voiceTranscribe(audio);

    const ipcAudio = electronMocks.invoke.mock.calls[0]?.[1];
    expect(Buffer.isBuffer(ipcAudio)).toBe(true);
    expect(Array.from(ipcAudio as Buffer)).toEqual([4, 5, 6]);
  });

  it("converts browser ArrayBuffer STT input to a main-process Buffer", async () => {
    const audio = Uint8Array.from([10, 11, 12]).buffer;
    electronMocks.invoke.mockResolvedValue({
      success: true,
      text: "ok",
      error: null,
      provider: "groq",
    });

    await voiceApi().voiceTranscribe(audio);

    const ipcAudio = electronMocks.invoke.mock.calls[0]?.[1];
    expect(Buffer.isBuffer(ipcAudio)).toBe(true);
    expect(Array.from(ipcAudio as Buffer)).toEqual([10, 11, 12]);
  });

  it("returns desktop TTS Buffers without copying or reshaping them", async () => {
    const audio = Buffer.from([7, 8, 9]);
    electronMocks.invoke.mockResolvedValue({
      success: true,
      audio,
      error: null,
    });

    const result = await voiceApi().voiceSynthesize("hello");

    expect(result.audio).toBe(audio);
  });
});

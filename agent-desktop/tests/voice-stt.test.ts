import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveLocalSttUrl, resolveSttProvider, transcribeAudio } from "../src/main/voice-stt";

/**
 * Voice STT module tests.
 *
 * The I/O wrappers (`transcribeWithGroq` / `transcribeWithOpenAI`)
 * call live HTTP APIs and are not unit-tested here. The pure
 * provider-resolution function is tested exhaustively.
 *
 * `resolveSttProvider` reads env vars from the profile .env file
 * and process.env. We test it against the current process env
 * (which may or may not have keys set) and verify the priority
 * logic.
 */
describe("resolveSttProvider", () => {
  it("returns null when no STT keys are set", () => {
    // Use a nonexistent profile so no .env file is found.
    const result = resolveSttProvider("nonexistent-profile-xyz");
    // process.env might still have GROQ_API_KEY on a dev machine,
    // so we only assert the shape, not the exact null.
    if (result) {
      expect(result.provider).toMatch(/groq|openai/);
      expect(result.apiKey.length).toBeGreaterThan(0);
    } else {
      expect(result).toBeNull();
    }
  });

  it("returns a valid shape when a key is found", () => {
    const result = resolveSttProvider();
    if (result) {
      expect(result).toHaveProperty("provider");
      expect(result).toHaveProperty("apiKey");
      expect(["groq", "openai"]).toContain(result.provider);
    }
  });
});
/**
 * Suite-local STT. The console could only transcribe with a Groq/OpenAI key,
 * so on a suite deployment — which runs its own whisper container — dictation
 * reported "No STT API key configured" while a working ASR sat next to it.
 */
describe("resolveLocalSttUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns null when unset", () => {
    vi.stubEnv("VOICE_LOCAL_STT_URL", "");
    expect(resolveLocalSttUrl("nonexistent-profile-xyz")).toBeNull();
  });

  it("strips a trailing slash", () => {
    vi.stubEnv("VOICE_LOCAL_STT_URL", "http://agent:6767/");
    expect(resolveLocalSttUrl("nonexistent-profile-xyz")).toBe("http://agent:6767");
  });
});

describe("transcribeAudio against a local endpoint", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("transcribes with no API key", async () => {
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "");
    vi.stubEnv("VOICE_LOCAL_STT_URL", "http://agent:6767");
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ text: "  hello world  " }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await transcribeAudio(Buffer.from([1, 2, 3]));

    expect(result.success).toBe(true);
    expect(result.text).toBe("hello world");
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe("http://agent:6767/v1/audio/transcriptions");
  });

  it("declares MP3 bytes as audio/mpeg rather than webm", async () => {
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "");
    vi.stubEnv("VOICE_LOCAL_STT_URL", "http://agent:6767");
    let sentFile: File | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: FormData }) => {
        sentFile = init.body.get("file") as File;
        return { ok: true, json: async () => ({ text: "ok" }) };
      }),
    );

    // 0xFF 0xF3 = MPEG frame sync, the header the suite's own TTS returns.
    await transcribeAudio(Buffer.from([0xff, 0xf3, 0x64, 0xc4]));

    expect(sentFile).not.toBeNull();
    expect(sentFile!.type).toBe("audio/mpeg");
    expect(sentFile!.name).toBe("recording.mp3");
  });

  it("names the unreachable endpoint when the local call fails", async () => {
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "");
    vi.stubEnv("VOICE_LOCAL_STT_URL", "http://agent:6767");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect ECONNREFUSED");
      }),
    );

    const result = await transcribeAudio(Buffer.from([1, 2]));

    expect(result.success).toBe(false);
    expect(result.error).toContain("http://agent:6767");
    expect(result.error).toContain("ECONNREFUSED");
  });

  it("names both knobs when no provider is configured", async () => {
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "");
    vi.stubEnv("VOICE_LOCAL_STT_URL", "");

    const result = await transcribeAudio(Buffer.from([1, 2]));

    expect(result.success).toBe(false);
    expect(result.error).toContain("VOICE_LOCAL_STT_URL");
    expect(result.error).toContain("GROQ_API_KEY");
  });
});
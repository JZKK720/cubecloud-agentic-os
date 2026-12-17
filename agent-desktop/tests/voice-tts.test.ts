import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resolveLocalTtsUrl,
  resolveTtsApiKey,
  resolveTtsVoice,
  synthesizeSpeech,
} from "../src/main/voice-tts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/**
 * Voice TTS module tests.
 *
 * The I/O wrapper (`synthesizeSpeech`) calls the live OpenAI TTS
 * API and is not unit-tested here. The pure key-resolution function
 * is tested for shape correctness.
 */
describe("resolveTtsApiKey", () => {
  it("returns null or a non-empty string", () => {
    const result = resolveTtsApiKey("nonexistent-profile-xyz");
    if (result) {
      expect(typeof result).toBe("string");
      expect(result.length).toBeGreaterThan(0);
    } else {
      expect(result).toBeNull();
    }
  });

  it("returns a string when the key is in process.env", () => {
    // On a dev machine VOICE_TOOLS_OPENAI_KEY may be set.
    const result = resolveTtsApiKey();
    if (result) {
      expect(typeof result).toBe("string");
    }
  });
});
/**
 * Suite-local TTS provider.
 *
 * The console used to require `VOICE_TOOLS_OPENAI_KEY`, so on a suite
 * deployment (which runs its own Qwen3-TTS container) "Speak" could never
 * work. These lock the provider selection and, more importantly, that a
 * failure stays an honest `{success:false, error}` shape instead of throwing:
 * the module's contract is "never throws".
 */
describe("resolveLocalTtsUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns null when no local endpoint is configured", () => {
    vi.stubEnv("VOICE_LOCAL_TTS_URL", "");
    vi.stubEnv("VOICE_TOOLS_OPENAI_BASE_URL", "");
    expect(resolveLocalTtsUrl("nonexistent-profile-xyz")).toBeNull();
  });

  it("honours VOICE_LOCAL_TTS_URL and strips a trailing slash", () => {
    vi.stubEnv("VOICE_LOCAL_TTS_URL", "http://agent:6767/");
    vi.stubEnv("VOICE_TOOLS_OPENAI_BASE_URL", "");
    expect(resolveLocalTtsUrl("nonexistent-profile-xyz")).toBe(
      "http://agent:6767",
    );
  });

  it("falls back to an OpenAI-compatible base URL", () => {
    vi.stubEnv("VOICE_LOCAL_TTS_URL", "");
    vi.stubEnv("VOICE_TOOLS_OPENAI_BASE_URL", "http://tts.local:8890");
    expect(resolveLocalTtsUrl("nonexistent-profile-xyz")).toBe(
      "http://tts.local:8890",
    );
  });

  it("prefers the explicit local knob over the compatible base URL", () => {
    vi.stubEnv("VOICE_LOCAL_TTS_URL", "http://local:1111");
    vi.stubEnv("VOICE_TOOLS_OPENAI_BASE_URL", "http://compat:2222");
    expect(resolveLocalTtsUrl("nonexistent-profile-xyz")).toBe(
      "http://local:1111",
    );
  });
});

describe("synthesizeSpeech against a local endpoint", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("speaks through the local endpoint with no API key", async () => {
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "");
    vi.stubEnv("VOICE_LOCAL_TTS_URL", "http://agent:6767");
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const fetchMock = vi.fn(async () => ({
      ok: true,
      headers: new Headers({ "content-type": "audio/mpeg" }),
      arrayBuffer: async () => bytes.buffer,
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await synthesizeSpeech("hello", "Serena");

    expect(result.success).toBe(true);
    expect(result.error).toBeNull();
    expect(result.audio?.length).toBe(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://agent:6767/v1/audio/speech");
    // The speaker name must reach the provider verbatim.
    expect(JSON.parse(String(init.body))).toMatchObject({
      input: "hello",
      voice: "Serena",
    });
  });

  it("reports a JSON body as an error instead of unplayable bytes", async () => {
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "");
    vi.stubEnv("VOICE_LOCAL_TTS_URL", "http://agent:6767");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () => '{"detail":"no voice"}',
      })),
    );

    const result = await synthesizeSpeech("hello");

    expect(result.success).toBe(false);
    expect(result.audio).toBeNull();
    expect(result.error).toContain("JSON, not audio");
  });

  it("reports an empty audio body rather than a silent success", async () => {
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "");
    vi.stubEnv("VOICE_LOCAL_TTS_URL", "http://agent:6767");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        headers: new Headers({ "content-type": "audio/mpeg" }),
        arrayBuffer: async () => new ArrayBuffer(0),
      })),
    );

    const result = await synthesizeSpeech("hello");

    expect(result.success).toBe(false);
    expect(result.error).toContain("empty audio body");
  });

  it("names the unreachable endpoint when the local call fails", async () => {
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "");
    vi.stubEnv("VOICE_LOCAL_TTS_URL", "http://agent:6767");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect ECONNREFUSED");
      }),
    );

    const result = await synthesizeSpeech("hello");

    expect(result.success).toBe(false);
    expect(result.error).toContain("http://agent:6767");
    expect(result.error).toContain("ECONNREFUSED");
  });

  it("names both knobs when no provider is configured at all", async () => {
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "");
    vi.stubEnv("VOICE_LOCAL_TTS_URL", "");
    vi.stubEnv("VOICE_TOOLS_OPENAI_BASE_URL", "");

    const result = await synthesizeSpeech("hello");

    expect(result.success).toBe(false);
    expect(result.error).toContain("VOICE_TOOLS_OPENAI_KEY");
    expect(result.error).toContain("VOICE_LOCAL_TTS_URL");
  });
});
describe("resolveTtsVoice", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("leaves the caller's voice untouched for OpenAI", () => {
    expect(resolveTtsVoice("nova", false, "nonexistent-profile-xyz")).toBe(
      "nova",
    );
  });

  it("uses VOICE_LOCAL_TTS_VOICE for a local endpoint", () => {
    vi.stubEnv("VOICE_LOCAL_TTS_VOICE", "Serena");
    expect(resolveTtsVoice("nova", true, "nonexistent-profile-xyz")).toBe(
      "Serena",
    );
  });

  it("falls back to the caller's voice when no local speaker is named", () => {
    vi.stubEnv("VOICE_LOCAL_TTS_VOICE", "");
    expect(resolveTtsVoice("nova", true, "nonexistent-profile-xyz")).toBe(
      "nova",
    );
  });
});

describe("synthesizeSpeech", () => {
  it("returns exact fake audio bytes as a desktop-compatible Buffer", async () => {
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "test-openai-key");
    vi.stubEnv("VOICE_LOCAL_TTS_URL", "");
    vi.stubEnv("VOICE_TOOLS_OPENAI_BASE_URL", "");
    const bytes = Uint8Array.from([0, 1, 2, 127, 128, 255]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        arrayBuffer: async () => bytes.slice().buffer,
      })),
    );

    const result = await synthesizeSpeech(
      "speak this",
      "nova",
      "nonexistent-profile-xyz",
    );

    expect(result.success).toBe(true);
    expect(Buffer.isBuffer(result.audio)).toBe(true);
    expect(Array.from(result.audio as Buffer)).toEqual(Array.from(bytes));
  });
});
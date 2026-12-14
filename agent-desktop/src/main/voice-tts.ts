/**
 * Voice text-to-speech (TTS) synthesis.
 *
 * Cubecloud-original work (2026). Distributed under the dual
 * license per `LICENSE` (AGPL-3.0-or-later OR Apache-2.0 OR MIT);
 * see `BRANDING_AND_LICENSE.md` for the per-path provenance
 * breakdown.
 *
 * Background:
 *   The desktop already has a `tts` toolset toggle (tools.ts) and a
 *   `VOICE_TOOLS_OPENAI_KEY` config field whose hint says "For
 *   Whisper STT and TTS". This module wires that key to OpenAI's
 *   TTS API so the agent can speak responses aloud.
 *
 * Design constraints:
 *   - Uses OpenAI TTS (tts-1 model, hardcoded —no model picker).
 *     The same `VOICE_TOOLS_OPENAI_KEY` powers both STT and TTS.
 *   - Returns audio as a Buffer (MP3). The renderer plays it via
 *     an <audio> element or the Web Audio API. Audio never touches
 *     disk.
 *   - Never throws — degrades to an error string.
 *   - Bounded input length (4096 chars) to stay within OpenAI's
 *     TTS limit.
 */

import { readFileSync } from "fs";
import { join } from "path";
import { profileHome } from "./utils";

/**
 * Result of a TTS synthesis call.
 */
export interface VoiceTtsResult {
  /** true when synthesis succeeded. */
  success: boolean;
  /** MP3 audio buffer (empty on failure). */
  audio: Buffer | null;
  /** Error message on failure, or null on success. */
  error: string | null;
}

/** OpenAI TTS input limit. */
const MAX_INPUT_CHARS = 4096;

/**
 * Resolve the OpenAI API key for TTS from the profile env.
 * Uses `VOICE_TOOLS_OPENAI_KEY` (same key as STT).
 * Returns null if no key is set.
 */
export function resolveTtsApiKey(profile?: string): string | null {
  const env = loadProfileEnv(profile);
  return env.VOICE_TOOLS_OPENAI_KEY?.trim() || null;
}

/**
 * Resolve the local (suite) TTS base URL, or null when none is configured.
 *
 * This is the OpenAI-compatible `POST /v1/audio/speech` route the
 * cubecloud-agent server exposes on top of its own Qwen3-TTS container, so a
 * suite deployment can speak with no third-party key and no outbound network.
 *
 * `VOICE_TOOLS_OPENAI_BASE_URL` is honoured first because it is what a user
 * points at any OpenAI-compatible TTS. `VOICE_LOCAL_TTS_URL` is the explicit
 * local knob and wins when both are set, since naming it is a clearer intent.
 */
export function resolveLocalTtsUrl(profile?: string): string | null {
  const env = loadProfileEnv(profile);
  const explicit = env.VOICE_LOCAL_TTS_URL?.trim();
  if (explicit) return trimTrailingSlash(explicit);
  const compat = env.VOICE_TOOLS_OPENAI_BASE_URL?.trim();
  if (compat) return trimTrailingSlash(compat);
  return null;
}

/**
 * Resolve the voice name to send to whichever provider is active.
 *
 * The two providers name voices differently: OpenAI uses alloy/echo/nova…,
 * the suite's Qwen3-TTS names its speakers (e.g. "Serena"). Passing the
 * OpenAI default through to the suite would be rejected, so an explicit
 * `VOICE_LOCAL_TTS_VOICE` overrides the caller's OpenAI-shaped argument when
 * the local endpoint is in use.
 */
export function resolveTtsVoice(
  voice: string,
  usingLocal: boolean,
  profile?: string,
): string {
  if (!usingLocal) return voice;
  const env = loadProfileEnv(profile);
  return env.VOICE_LOCAL_TTS_VOICE?.trim() || voice;
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Speak through an OpenAI-compatible local endpoint.
 *
 * The suite's server accepts `{input, voice}` and answers `audio/mpeg`, so the
 * same request shape works against it and against any compatible gateway. The
 * `voice` name is passed through verbatim: the Qwen3-TTS container names its
 * speakers (e.g. "Serena") while OpenAI uses "alloy"/"nova", and translating
 * between them would silently change what the user hears.
 */
async function synthesizeLocalSpeech(
  url: string,
  text: string,
  voice: string,
): Promise<VoiceTtsResult> {
  try {
    const res = await fetch(`${url}/v1/audio/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: text, voice }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return {
        success: false,
        audio: null,
        error: `Local TTS failed (HTTP ${res.status}): ${body.slice(0, 120)}`,
      };
    }
    const contentType = res.headers.get("content-type") ?? "";
    // A JSON body means the endpoint answered with an error object rather
    // than audio; surfacing it beats handing the renderer unplayable bytes.
    if (contentType.includes("application/json")) {
      const body = await res.text().catch(() => "");
      return {
        success: false,
        audio: null,
        error: `Local TTS returned JSON, not audio: ${body.slice(0, 120)}`,
      };
    }
    const arrayBuffer = await res.arrayBuffer();
    if (arrayBuffer.byteLength === 0) {
      return {
        success: false,
        audio: null,
        error: "Local TTS returned an empty audio body.",
      };
    }
    return { success: true, audio: Buffer.from(arrayBuffer), error: null };
  } catch (err) {
    const msg = (err as Error).message ?? "Local TTS synthesis failed";
    return {
      success: false,
      audio: null,
      error: `Local TTS unreachable at ${url}: ${msg.slice(0, 180)}`,
    };
  }
}

/**
 * Load env vars from the profile .env file. Mirrors the same
 * pattern in voice-stt.ts.
 */
function loadProfileEnv(profile?: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string") env[k] = v;
  }
  const envFile = join(profileHome(profile), ".env");
  try {
    const content = readFileSync(envFile, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      env[key] = val;
    }
  } catch {
    // .env may not exist — fall back to process.env.
  }
  return env;
}

/**
 * Synthesize text to speech.
 *
 * Provider order: a configured local endpoint (`VOICE_LOCAL_TTS_URL` or
 * `VOICE_TOOLS_OPENAI_BASE_URL`) first, else OpenAI `tts-1`. Returns an MP3
 * buffer. Never throws.
 *
 * @param text  The text to speak (truncated to 4096 chars).
 * @param voice Voice name, passed through to the provider: "alloy" |
 *              "echo" | "fable" | "onyx" | "nova" | "shimmer" for OpenAI,
 *              or a local speaker name (e.g. "Serena"). Defaults to "nova".
 * @param profile Optional Hermes profile name.
 */
export async function synthesizeSpeech(
  text: string,
  voice: "alloy" | "echo" | "fable" | "onyx" | "nova" | "shimmer" = "nova",
  profile?: string,
): Promise<VoiceTtsResult> {
  const apiKey = resolveTtsApiKey(profile);
  const localUrl = resolveLocalTtsUrl(profile);

  if (!apiKey && !localUrl) {
    return {
      success: false,
      audio: null,
      error:
        "No TTS provider configured. Set VOICE_TOOLS_OPENAI_KEY, or " +
        "VOICE_LOCAL_TTS_URL to use a local OpenAI-compatible server.",
    };
  }

  const truncated = text.slice(0, MAX_INPUT_CHARS);
  if (!truncated.trim()) {
    return {
      success: false,
      audio: null,
      error: "Nothing to speak —empty text.",
    };
  }

  // A configured local endpoint is preferred: it needs no key and no outbound
  // network, which is the normal case on a suite deployment.
  if (localUrl) {
    const local = await synthesizeLocalSpeech(
      localUrl,
      truncated,
      resolveTtsVoice(voice, true, profile),
    );
    if (local.success || !apiKey) return local;
    // Local failed but a key exists — fall through to OpenAI rather than
    // leaving the user with nothing to hear.
  }

  if (!apiKey) {
    return {
      success: false,
      audio: null,
      error: "No TTS API key configured. Set VOICE_TOOLS_OPENAI_KEY in Settings.",
    };
  }

  try {
    const res = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "tts-1",
        voice,
        input: truncated,
        response_format: "mp3",
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return {
        success: false,
        audio: null,
        error: `OpenAI TTS failed (HTTP ${res.status}): ${body.slice(0, 120)}`,
      };
    }

    const arrayBuffer = await res.arrayBuffer();
    return {
      success: true,
      audio: Buffer.from(arrayBuffer),
      error: null,
    };
  } catch (err) {
    const msg = (err as Error).message ?? "TTS synthesis failed";
    return {
      success: false,
      audio: null,
      error: msg.slice(0, 200),
    };
  }
}
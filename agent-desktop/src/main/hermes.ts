import { type ChildProcess, spawn } from "child_process";
import { randomUUID } from "crypto";
import {
  existsSync,
  readFileSync,
  appendFileSync,
  unlinkSync,
  mkdirSync,
  createWriteStream,
} from "fs";
import { join } from "path";
import { homedir } from "os";
import http from "http";
import https from "https";
import {
  HERMES_HOME,
  HERMES_REPO,
  HERMES_PYTHON,
  hermesCliArgs,
  getEnhancedPath,
} from "./homer";
import { readMemory } from "./memory";
import {
  compressForChat,
  isOllamaLikeProvider,
  type HeadroomChatMessage,
} from "./headroom-chat";
import { loadHeadroomConfig } from "./headroom";
import {
  runBeforeModelChain,
  createBeforeModelChain,
  type BeforeModelBlock,
  type ChatMessage as MiddlewareChatMessage,
} from "./chat-middleware";
import {
  createLayaBeforeModelChain,
  type LayaDecideFn,
} from "./laya-middlewares";
import {
  findInstalledSkillDir,
  getSkillContent,
  listBundledSkills,
  listInstalledSkills,
} from "./skills";
import {
  buildSkillCatalog,
  type SkillCatalog,
  type SkillCatalogEntry,
} from "./skills-progressive";
import { getConfigValue } from "./config";
import { createHarnessRegistry } from "./harnesses/registry";
import {
  canRouteThroughHarness,
  runTurnThroughHarness,
} from "./harness-chat";
import { createKnowledgeVault } from "@cubecloud/platform-core";
import {
  getApiServerKey,
  getConnectionConfig,
  getModelConfig,
  readEnv,
  setConfigValue,
  setEnvValue,
} from "./config";
import {
  getSshTunnelUrl,
  isSshTunnelActive,
  isSshTunnelHealthy,
  startSshTunnel,
} from "./ssh-tunnel";
import { sshReadRemoteGatewayAuth } from "./ssh-remote";
import { buildHiddenSkillFragment } from "./skills-harness";
import {
  pidIsAliveAs,
  stripAnsi,
  profileHome,
  getActiveProfileNameSync,
} from "./utils";
import { readModels, resolveModelProvider } from "./models";
import { HIDDEN_SUBPROCESS_OPTIONS } from "./process-options";
import { type Attachment, escapeXmlAttr } from "../shared/attachments";
import type { ConnectionDiagnostic } from "../shared/connection-diagnostics";
import type { GatewayRuntimePresetId } from "../shared/gateway-runtime-presets";
import {
  DEFAULT_LOCAL_GATEWAY_PORT,
  DEFAULT_LOCAL_GATEWAY_URL,
  RAVEN_DEFAULT_PORT,
} from "../shared/runtime-defaults";

const LOCAL_API_URL = DEFAULT_LOCAL_GATEWAY_URL;

/**
 * Normalise a remote-mode URL the user typed into the connection
 * settings.  Strips trailing slashes and, importantly, a trailing
 * `/v1` segment — callers append `/v1/<path>` themselves, so leaving
 * the user's `/v1` would produce `http://host/v1/v1/chat/completions`
 * → 404.  Reported as #266 (multiple users entered the URL "with
 * /v1" because the gateway's curl examples show that form).
 *
 * Also maps `ws://` → `http://` and `wss://` → `https://` so users can
 * paste an OpenClaw gateway URL from the upstream WS-first docs and still
 * reach the app's HTTP-compatible attach path.
 *
 * Also tolerates trailing whitespace and the rare `/v1/` (slash-suffixed)
 * form.  Returns the cleaned string.
 */
export function normaliseRemoteUrl(raw: string): string {
  let url = (raw || "").trim();
  url = url.replace(/^wss:\/\//i, "https://");
  url = url.replace(/^ws:\/\//i, "http://");
  // Strip trailing slashes
  url = url.replace(/\/+$/, "");
  // Strip trailing `/v1` (callers append /v1/<path> themselves)
  url = url.replace(/\/v1$/i, "");
  // Strip trailing `/api/health` (IronClaw's health endpoint — users
  // paste the full health URL from the preset's remoteExampleUrl, but
  // the chat path needs the bare host:port so /v1/chat/completions
  // resolves correctly).
  url = url.replace(/\/api\/health$/i, "");
  return url;
}

export function getApiUrl(): string {
  const conn = getConnectionConfig();
  if (conn.mode === "ssh") {
    const sshUrl = getSshTunnelUrl();
    if (!sshUrl) throw new Error("SSH tunnel is not active");
    return normaliseRemoteUrl(sshUrl);
  }
  if (conn.mode === "remote" && conn.remoteUrl) {
    return normaliseRemoteUrl(conn.remoteUrl);
  }
  return LOCAL_API_URL;
}

/**
 * Resolve the local gateway base URL, honouring a host-side override.
 *
 * `LOCAL_API_URL` is `127.0.0.1:8642`, which is correct for the desktop but
 * wrong for the console kernel: a container's loopback is its own, so
 * `127.0.0.1:8642` inside the kernel container is ECONNREFUSED while the
 * host's Hermes answers fine on `host.docker.internal:8642`.
 *
 * Without this, `POST /api/ag-ui/run` returned a well-formed
 * RUN_STARTED → RUN_FINISHED with no text between them — the turn failed
 * silently, which reads to a consumer as "the model said nothing".
 *
 * `CONSOLE_RUNTIME_BASE_URL` is read from the environment rather than the
 * config file because it describes where this *process* runs, not a user
 * preference: the same config file is used by the desktop and by the
 * kernel, so persisting it would break the desktop.
 */
export function getApiUrlWithEnvOverride(): string {
  const override = (process.env.CONSOLE_RUNTIME_BASE_URL || "").trim();
  // Only applies to the local path. A remote/ssh connection is explicit
  // operator intent and must win over an environment default.
  const conn = getConnectionConfig();
  if (conn.mode === "local" && override && /^https?:\/\//i.test(override)) {
    return normaliseRemoteUrl(override);
  }
  return getApiUrl();
}

/**
 * The bearer for the local gateway, with a process-env fallback.
 *
 * `getApiServerKey()` resolves from the desktop's config file and the
 * per-profile `.env` — both of which the console kernel has none of. A
 * containerised kernel therefore sent no Authorization header, Hermes
 * answered 401 `gateway_auth_failed`, and the AG-UI endpoint returned an
 * empty turn instead of surfacing the failure.
 *
 * `HERMES_API_SERVER_KEY` is how the container is told the shared secret.
 * It comes from the process environment, so it is never written into a
 * config file that could be committed.
 */
export function getApiServerKeyWithEnvFallback(profile?: string): string {
  const fromConfig = getApiServerKey(profile);
  if (fromConfig) return fromConfig;
  return (process.env.HERMES_API_SERVER_KEY || "").trim();
}

export function isRemoteMode(): boolean {
  const mode = getConnectionConfig().mode;
  return mode === "remote" || mode === "ssh";
}

/** True only for pure remote HTTP — SSH tunnel has full local access via SSH exec */
export function isRemoteOnlyMode(): boolean {
  return getConnectionConfig().mode === "remote";
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    // Docker Desktop maps host.docker.internal to the host loopback on
    // Windows/macOS. A gateway reachable via this hostname is still a
    // local runtime, so the local API_SERVER_KEY applies.
    hostname === "host.docker.internal"
  );
}

function isLoopbackRemoteUrl(rawUrl: string): boolean {
  try {
    return isLoopbackHostname(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
}

// Cached gateway auth secret read from the remote environment when an SSH
// tunnel starts and the user did not supply one explicitly.
let _sshRemoteApiKey = "";

export function setSshRemoteApiKey(key: string): void {
  _sshRemoteApiKey = key;
}

export function getRemoteAuthHeader(): Record<string, string> {
  const conn = getConnectionConfig();
  if (conn.mode === "ssh") {
    if (_sshRemoteApiKey)
      return { Authorization: `Bearer ${_sshRemoteApiKey}` };
    if (conn.apiKey) {
      return { Authorization: `Bearer ${conn.apiKey}` };
    }
    return {};
  }
  if (conn.mode === "remote") {
    if (conn.apiKey) {
      return { Authorization: `Bearer ${conn.apiKey}` };
    }
    if (conn.remoteUrl && isLoopbackRemoteUrl(conn.remoteUrl)) {
      const localKey = getApiServerKey();
      return localKey ? { Authorization: `Bearer ${localKey}` } : {};
    }
  }
  // Local mode reaches the gateway on this machine's loopback, which still
  // requires the shared secret. Falling through to `{}` here meant the
  // desktop sent no Authorization header at all; it worked only because the
  // in-process gateway tolerates a missing key when one is not configured.
  // The containerised kernel has no config file, so it needs the
  // environment fallback to authenticate at all.
  const localKey = getApiServerKeyWithEnvFallback();
  return localKey ? { Authorization: `Bearer ${localKey}` } : {};
}

function resolveRemoteApiKey(url: string, apiKey?: string): string {
  if (apiKey !== undefined) return apiKey;

  const conn = getConnectionConfig();
  if (conn.mode !== "remote") return "";
  if (conn.apiKey) {
    if (!conn.remoteUrl) return conn.apiKey;
    if (normaliseRemoteUrl(conn.remoteUrl) !== normaliseRemoteUrl(url)) {
      return "";
    }
    return conn.apiKey;
  }
  if (conn.remoteUrl && isLoopbackRemoteUrl(conn.remoteUrl)) {
    return getApiServerKey();
  }
  return "";
}

type GatewayRuntimeKind = GatewayRuntimePresetId;

const OPENCLAW_DEFAULT_AGENT_MODEL = "openclaw/default";
const gatewayRuntimeCache = new Map<string, GatewayRuntimeKind>();

function gatewayRuntimeCacheKey(url: string): string {
  return normaliseRemoteUrl(url).toLowerCase();
}

function getCachedGatewayRuntime(url: string): GatewayRuntimeKind | null {
  return gatewayRuntimeCache.get(gatewayRuntimeCacheKey(url)) ?? null;
}

function cacheGatewayRuntime(url: string, kind: GatewayRuntimeKind): void {
  gatewayRuntimeCache.set(gatewayRuntimeCacheKey(url), kind);
}

function resolveProbeHeaders(
  url: string,
  apiKey?: string,
): Record<string, string> {
  if (apiKey !== undefined) {
    return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  }

  const conn = getConnectionConfig();
  if (conn.mode === "ssh") {
    const sshApiKey = _sshRemoteApiKey || conn.apiKey;
    return sshApiKey ? { Authorization: `Bearer ${sshApiKey}` } : {};
  }

  const resolved = resolveRemoteApiKey(url);
  return resolved ? { Authorization: `Bearer ${resolved}` } : {};
}

function isAuthStatusCode(statusCode: number): boolean {
  return statusCode === 401 || statusCode === 403;
}

function requestText(
  target: string,
  headers: Record<string, string>,
  timeout = 5000,
): Promise<{ statusCode: number; body: string } | null> {
  return new Promise((resolve) => {
    const requester = target.startsWith("https") ? https : http;
    const req = requester.request(
      target,
      { method: "GET", timeout, headers },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        if (typeof res.on !== "function") {
          if (typeof res.resume === "function") {
            res.resume();
          }
          resolve({ statusCode, body: "" });
          return;
        }

        let body = "";
        res.on("data", (chunk) => {
          body += chunk.toString();
        });
        res.on("end", () => {
          resolve({ statusCode, body });
        });
      },
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.end();
  });
}

function isOpenClawModelsResponse(body: string): boolean {
  if (!body) return false;

  try {
    const parsed = JSON.parse(body) as {
      data?: Array<{ id?: string }>;
    };
    return Array.isArray(parsed.data)
      ? parsed.data.some(
          (entry) =>
            typeof entry?.id === "string" &&
            /^openclaw(?:\/|$)/i.test(entry.id),
        )
      : false;
  } catch {
    return /openclaw\/default/i.test(body);
  }
}

export async function diagnoseRemoteConnection(
  url: string,
  expectedRuntime?: GatewayRuntimePresetId,
  apiKey?: string,
): Promise<ConnectionDiagnostic> {
  const useCache = expectedRuntime === undefined && apiKey === undefined;
  if (useCache) {
    const cached = getCachedGatewayRuntime(url);
    if (cached) {
      return {
        ok: true,
        code: "ok",
        transport: "remote",
        runtime: cached,
        statusCode: 200,
      };
    }
  }

  const baseUrl = normaliseRemoteUrl(url);
  const headers = resolveProbeHeaders(url, apiKey);


  // V2.10.76 — Raven detection. Raven is EverMind's self-improving
  // agent harness. Its HTTP gateway exposes /health and returns a
  // distinctive shape that includes "runtime":"raven" (or
  // "runtime":"evermind"). Probe this BEFORE the Hermes /health
  // check because both Raven and Hermes return 200 on /health —
  // without this branch, Raven gets misclassified as Hermes.
  //
  // Only run when the caller explicitly expects Raven
  // (expectedRuntime === "raven") or when auto-detecting AND the URL
  // port matches Raven's default (18792). This avoids an extra
  // round-trip for Hermes/OpenClaw/IronClaw URLs that can't be Raven.
  //
  // V2.10.84 — the body matcher accepts the shapes Raven actually
  // serves. `raven serve` answers `/health` with
  // {"ok":true,"service":"raven-serve",...}; older/other builds used a
  // `runtime` key. Matching only "runtime":"raven" made every real
  // Raven report itself as Hermes.
  const isRavenPort = (() => {
    try {
      return new URL(baseUrl).port === String(RAVEN_DEFAULT_PORT);
    } catch {
      return false;
    }
  })();
  if (expectedRuntime === "raven" || (useCache && isRavenPort)) {
    const ravenResponse = await requestText(`${baseUrl}/health`, headers);
    // Raven serves the service marker with varying whitespace
    // (`"service": "raven-serve"` on the live 0.2.8 gateway, compact
    // elsewhere), so match on the token, not the exact JSON slice.
    if (
      ravenResponse?.statusCode === 200 &&
      (ravenResponse.body.includes("raven-serve") ||
        ravenResponse.body.includes('"runtime":"raven"') ||
        ravenResponse.body.includes('"runtime":"evermind"') ||
        ravenResponse.body.includes('"evermind"'))
    ) {
      if (useCache) {
        cacheGatewayRuntime(url, "raven");
      }
      return {
        ok: true,
        code: "ok",
        transport: "remote",
        runtime: "raven",
        statusCode: ravenResponse.statusCode,
      };
    }
    // On auth or non-200, fall through to the Hermes probe — both
    // use /health, so we can't distinguish them on a non-200 response.
  }

  const hermesResponse = await requestText(`${baseUrl}/health`, headers);

  if (hermesResponse?.statusCode === 200) {
    if (useCache) {
      cacheGatewayRuntime(url, "hermes");
    }
    return {
      ok: true,
      code: "ok",
      transport: "remote",
      runtime: "hermes",
      statusCode: hermesResponse.statusCode,
    };
  }

  if (hermesResponse && isAuthStatusCode(hermesResponse.statusCode)) {
    return {
      ok: false,
      code: "auth",
      transport: "remote",
      runtime: "hermes",
      statusCode: hermesResponse.statusCode,
    };
  }

  const openClawResponse = await requestText(`${baseUrl}/v1/models`, headers);
  if (openClawResponse?.statusCode === 200) {
    if (isOpenClawModelsResponse(openClawResponse.body)) {
      if (useCache) {
        cacheGatewayRuntime(url, "openclaw");
      }
      return {
        ok: true,
        code: "ok",
        transport: "remote",
        runtime: "openclaw",
        statusCode: openClawResponse.statusCode,
      };
    }
  }

  if (openClawResponse && isAuthStatusCode(openClawResponse.statusCode)) {
    return {
      ok: false,
      code: "auth",
      transport: "remote",
      runtime: "openclaw",
      statusCode: openClawResponse.statusCode,
    };
  }

  if (expectedRuntime === "openclaw" && (hermesResponse || openClawResponse)) {
    return {
      ok: false,
      code: "openclaw-compat-disabled",
      transport: "remote",
      runtime: null,
      statusCode:
        openClawResponse?.statusCode ?? hermesResponse?.statusCode ?? null,
    };
  }

  if (hermesResponse || openClawResponse) {
    return {
      ok: false,
      code: "wrong-port",
      transport: "remote",
      runtime: null,
      statusCode:
        hermesResponse?.statusCode ?? openClawResponse?.statusCode ?? null,
    };
  }

  return {
    ok: false,
    code: "unreachable",
    transport: "remote",
    runtime: null,
    statusCode: null,
  };
}

export async function detectGatewayRuntime(
  url: string,
  apiKey?: string,
): Promise<GatewayRuntimeKind | null> {
  const diagnostic = await diagnoseRemoteConnection(url, undefined, apiKey);
  return diagnostic.ok ? diagnostic.runtime : null;
}

function resolveOpenClawModelOverride(
  model: string | undefined,
): string | null {
  const trimmed = (model || "").trim();
  if (!trimmed || trimmed === "hermes-agent") {
    return null;
  }
  if (/^openclaw(?:[:/]|$)/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export async function ensureSshTunnelIfNeeded(): Promise<void> {
  const conn = getConnectionConfig();
  if (
    conn.mode === "ssh" &&
    (!isSshTunnelActive() || !(await isSshTunnelHealthy()))
  ) {
    await startSshTunnel(conn.ssh);
    if (!conn.apiKey) {
      setSshRemoteApiKey(await sshReadRemoteGatewayAuth(conn.ssh));
    }
  }
}

/**
 * Providers whose chat path the desktop wires up explicitly with
 * `OPENAI_BASE_URL` + a resolved `OPENAI_API_KEY` — rather than relying
 * on the agent's native provider routing.
 *
 * The original set was just *local* LLM endpoints (lmstudio / ollama /
 * vllm / llamacpp) plus the generic `custom` entry. That meant the
 * built-in remote OpenAI-compatible providers (Groq, DeepSeek,
 * Together, Fireworks, Cerebras, Mistral) — which are defined in
 * `src/renderer/src/constants.ts:LOCAL_PRESETS` with their own
 * `baseUrl` + `envKey` — slipped past this branch and tripped an
 * upstream hermes-agent fallback that misroutes the request to
 * OpenAI's API while still sending the user's provider key, producing
 * a 401 like *"Incorrect API key provided: sk-… You can find your
 * API key at https://platform.openai.com/account/api-keys."*
 *
 * Including them here lets the same `URL_KEY_MAP` lookup that already
 * handles `provider="custom"` with a known commercial host also fire
 * when the user picks the built-in entry — same routing, same key,
 * no upstream-fallback leak.
 */
const OPENAI_COMPAT_PROVIDERS = new Set([
  // Generic
  "custom",
  // Local LLMs
  "lmstudio",
  "ollama",
  "vllm",
  "llamacpp",
  // Built-in remote OpenAI-compatible providers (must stay in sync
  // with the `id` field of remote-group entries in renderer
  // `LOCAL_PRESETS`).
  "groq",
  "deepseek",
  "together",
  "fireworks",
  "cerebras",
  "mistral",
]);

// Map base-URL patterns to the API key env var they need
const URL_KEY_MAP: Array<{ pattern: RegExp; envKey: string }> = [
  { pattern: /openrouter\.ai/i, envKey: "OPENROUTER_API_KEY" },
  { pattern: /anthropic\.com/i, envKey: "ANTHROPIC_API_KEY" },
  { pattern: /openai\.com/i, envKey: "OPENAI_API_KEY" },
  { pattern: /huggingface\.co/i, envKey: "HF_TOKEN" },
  { pattern: /api\.groq\.com/i, envKey: "GROQ_API_KEY" },
  { pattern: /api\.deepseek\.com/i, envKey: "DEEPSEEK_API_KEY" },
  { pattern: /api\.together\.xyz/i, envKey: "TOGETHER_API_KEY" },
  { pattern: /api\.fireworks\.ai/i, envKey: "FIREWORKS_API_KEY" },
  { pattern: /api\.cerebras\.ai/i, envKey: "CEREBRAS_API_KEY" },
  { pattern: /api\.mistral\.ai/i, envKey: "MISTRAL_API_KEY" },
  { pattern: /api\.perplexity\.ai/i, envKey: "PERPLEXITY_API_KEY" },
];

interface ChatHandle {
  abort: () => void;
}

// ────────────────────────────────────────────────────
//  API Server health check
// ────────────────────────────────────────────────────

function isApiServerReady(): Promise<boolean> {
  return new Promise((resolve) => {
    // Use the env-aware URL: inside the console kernel the runtime lives on
    // host.docker.internal, not the container's own loopback. Reading
    // getApiUrl() here probed 127.0.0.1, decided the API server was down,
    // and fell through to the CLI spawn path — which then failed with
    // `spawn … ENOENT` because the container has no Hermes binary. The
    // turn failed at the transport-selection gate, not in the runtime.
    let url: string;
    try {
      url = `${getApiUrlWithEnvOverride()}/health`;
    } catch {
      // getApiUrlWithEnvOverride throws when the connection is pinned to SSH
      // but no tunnel is live (the config says "ssh" with an empty host, for
      // example). That is "not ready", not a fatal error: letting it escape
      // turned a health probe into a process-killing throw.
      resolve(false);
      return;
    }
    const mod = url.startsWith("https") ? https : http;
    // In local mode, getRemoteAuthHeader() returned {} — but the gateway may
    // gate /health behind the same API_SERVER_KEY it requires on
    // /v1/chat/completions. Merge the local key in (now env-aware) so the
    // health probe survives an auth-gated /health endpoint.
    const localKey = getApiServerKeyWithEnvFallback();
    const probeHeaders = {
      ...getRemoteAuthHeader(),
      ...(localKey ? { Authorization: `Bearer ${localKey}` } : {}),
    };
    const req = mod.request(
      url,
      { method: "GET", timeout: 1500, headers: probeHeaders },
      (res) => {
        resolve(res.statusCode === 200);
        res.resume();
      },
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForApiServerReady(timeoutMs = 8000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isApiServerReady()) return true;
    await delay(250);
  }
  return false;
}

// ────────────────────────────────────────────────────
//  Ensure API server is enabled in config
// ────────────────────────────────────────────────────

function ensureApiServerConfig(): void {
  try {
    const configPath = join(HERMES_HOME, "config.yaml");
    if (!existsSync(configPath)) return;
    const content = readFileSync(configPath, "utf-8");
    // If api_server is already configured, skip
    if (!/api_server/i.test(content)) {
      const addition = `
# Desktop app API server (auto-configured)
platforms:
  api_server:
    enabled: true
    extra:
      port: ${DEFAULT_LOCAL_GATEWAY_PORT}
      host: "127.0.0.1"
`;
      appendFileSync(configPath, addition, "utf-8");
    }

    // Auto-generate the API server shared secret if none of the 6
    // resolution sources are populated. Without this, a fresh local
    // install sends no Authorization header and the gateway rejects
    // every chat request with "Invalid API key" (issue #333 root cause
    // for the fresh-install case). The desktop-side comment at the old
    // line 755 claiming it auto-generated API_SERVER_KEY was false; this
    // is the real implementation.
    //
    // We write to .env API_SERVER_KEY (always works — setEnvValue
    // creates the key if missing) and also attempt
    // config.yaml api_server.token (only updates if the key already
    // exists, e.g. after `hermes setup`; setConfigValue silently drops
    // missing multi-segment paths to avoid corrupting YAML). The .env
    // write is the reliable path and matches the documented manual
    // workaround. getApiServerKey() reads .env as source #3/#4.
    if (!getApiServerKey()) {
      const generated = `desk-${randomUUID()}`;
      try {
        setEnvValue("API_SERVER_KEY", generated);
      } catch {
        /* non-fatal — .env write failed, continue */
      }
      try {
        setConfigValue("api_server.token", generated);
      } catch {
        /* non-fatal — config.yaml write failed or key absent */
      }
    }
  } catch {
    /* non-fatal */
  }
}

// ────────────────────────────────────────────────────
//  HTTP API streaming (fast path — no process spawn)
// ────────────────────────────────────────────────────

/**
 * Pull the streaming reasoning / thinking text from one SSE `delta`
 * object, if present. Two shapes seen in the wild:
 *
 *   - DeepSeek (reasoning models): `delta.reasoning_content`
 *   - OpenAI o1/o3-style streams + some OpenRouter routes:
 *     `delta.reasoning` (older OpenAI thinking-mode docs also use this
 *     field name).
 *
 * Returns `""` (falsy) for any other shape, so the caller can skip
 * forwarding without a null check.
 *
 * Exported so we can unit-test the field-extraction without booting
 * the whole HTTP path. (#352)
 */
export function extractReasoningDelta(delta: unknown): string {
  if (!delta || typeof delta !== "object") return "";
  const d = delta as Record<string, unknown>;
  if (typeof d.reasoning_content === "string" && d.reasoning_content)
    return d.reasoning_content;
  if (typeof d.reasoning === "string" && d.reasoning) return d.reasoning;
  return "";
}

export interface ChatCallbacks {
  onChunk: (text: string) => void;
  /** Streaming reasoning / thinking tokens, when the provider emits them
   *  alongside `content`. DeepSeek surfaces these as `delta.reasoning_content`;
   *  OpenAI o1/o3-style streams use `delta.reasoning`. Forwarded on a
   *  dedicated channel so the renderer can render the thinking bubble
   *  live instead of waiting for a state-DB refresh on focus change
   *  (issue #352). */
  onReasoningChunk?: (text: string) => void;
  onDone: (sessionId?: string) => void;
  onError: (error: string) => void;
  onToolProgress?: (tool: string) => void;
  /** Called when a tool call in the SSE stream requires human approval
   *  (per the tool policy rules). The callback receives the tool name
   *  and the command/parameters.
   *
   *  IMPORTANT: this fires AFTER the gateway has already run the tool. It is
   *  an observation for the transcript, not a gate — awaiting it cannot stop
   *  anything. The real gate is the before_model policy chain, which decides
   *  before a request is sent. Named `onToolApprovalObserved` so no caller
   *  can mistake it for permission control. */
  onToolApprovalObserved?: (toolName: string, command: string) => void;
  onUsage?: (usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cost?: number;
    rateLimitRemaining?: number;
    rateLimitReset?: number;
    /** Headroom compression stats for this turn. Undefined
     *  when Headroom is disabled, the sidecar isn't running,
     *  the conversation is too short, or the compress call
     *  timed out. Local Ollama / vLLM / LM Studio paths
     *  surface this so the user can see the savings on
     *  small-context local models. */
    headroom?: {
      compressed: boolean;
      tokensBefore: number;
      tokensAfter: number;
      savingsPercent: number;
      compressMs: number;
      providerHint: string;
      skipReason?: string;
      error?: string;
    };
    /** Middleware chain results for this turn. Surfaced so the
     *  renderer can show routing decisions and middleware stats
     *  (e.g. "routed to IronClaw for sandboxed execution").
     *  Undefined when the middleware chain hasn't been wired yet
     *  or when all middlewares skipped. */
    middleware?: Array<{
      label: string;
      applied: boolean;
      stats?: Record<string, unknown>;
    }>;
  }) => void;
}

type ChatContent =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    >;

/**
 * Build the OpenAI-compatible `content` payload for a user turn.
 *
 * - No attachments → plain string (preserves prompt-cache friendliness for
 *   the all-text path).
 * - Text-file attachments → inlined into the text part as `<file …>…</file>`
 *   wrappers (the gateway rejects `file`/`input_file` content parts, see
 *   gateway/platforms/api_server.py:263).
 * - Image attachments → emitted as `image_url` parts in the OpenAI vision
 *   format, which the gateway accepts and converts for Anthropic providers.
 * - Path-ref attachments → appended as `[Attached file: <abs-path>]` lines
 *   so the agent's existing file-reading skills can pick them up.  Works
 *   for PDFs/docx/binaries the gateway won't pass through inline.
 */
export function buildUserContent(
  text: string,
  attachments?: Attachment[],
): ChatContent {
  if (!attachments || attachments.length === 0) return text;

  const textFiles = attachments.filter((a) => a.kind === "text-file");
  const pathRefs = attachments.filter(
    (a) => a.kind === "path-ref" && typeof a.path === "string" && a.path,
  );
  const images = attachments.filter(
    (a) => a.kind === "image" && typeof a.dataUrl === "string" && a.dataUrl,
  );

  const parts: string[] = [];
  if (text.trim()) parts.push(text);
  for (const f of textFiles) {
    if (typeof f.text !== "string") continue;
    const name = escapeXmlAttr(f.name);
    const mime = escapeXmlAttr(f.mime || "text/plain");
    parts.push(`<file name="${name}" mime="${mime}">\n${f.text}\n</file>`);
  }
  if (pathRefs.length > 0) {
    const lines = pathRefs.map((f) => `[Attached file: ${f.path}]`);
    parts.push(lines.join("\n"));
  }
  const composedText = parts.join("\n\n");

  if (images.length === 0) return composedText;

  const imageParts = images.map((img) => ({
    type: "image_url" as const,
    image_url: { url: img.dataUrl! },
  }));

  // Omit the text part entirely when there's nothing to say — some
  // providers (Anthropic via Bedrock, certain vision endpoints) reject an
  // empty-string text part as `invalid_content_part`.
  if (!composedText) return imageParts;

  return [{ type: "text" as const, text: composedText }, ...imageParts];
}

/**
 * Build the system message that scopes a conversation to a working folder
 * (issue #27). Returns null when no folder is set (undefined / empty /
 * whitespace) so callers can skip injection. Exported for unit testing.
 */
export function contextFolderSystemMessage(
  contextFolder?: string,
): { role: "system"; content: string } | null {
  const folder = contextFolder?.trim();
  if (!folder) return null;
  return {
    role: "system",
    content:
      `The working folder for this conversation is ${folder}. ` +
      `When the user asks you to read, create, modify, or run project ` +
      `files, use the file, terminal, and code-execution tools with ` +
      `absolute paths under this folder.`,
  };
}

function sendMessageViaApi(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  _resumeSessionId?: string,
  history?: Array<{ role: string; content: string }>,
  attachments?: Attachment[],
  contextFolder?: string,
): ChatHandle {
  const mc = getModelConfig(profile);
  const controller = new AbortController();
  const apiUrl = getApiUrlWithEnvOverride();

  // Build full conversation from history + current message (standard OpenAI format).
  // History items are kept text-only — attachments from prior turns live in
  // the gateway's session state when resuming via session_id.
  const messages: Array<{ role: string; content: ChatContent }> = [];
  if (history && history.length > 0) {
    for (const msg of history) {
      messages.push({
        role: msg.role === "agent" ? "assistant" : msg.role,
        content: msg.content,
      });
    }
  }
  const userContent = buildUserContent(message, attachments);
  messages.push({ role: "user", content: userContent });

  // Context folder (issue #27): when the conversation is bound to a working
  // folder, prepend a system message so the agent scopes file/terminal work
  // there. Injected only at the request-build step — the renderer's visible
  // transcript stays clean, and getSessionMessages filters non-user/assistant
  // roles, so reloaded sessions stay clean too.
  const ctxSystem = contextFolderSystemMessage(contextFolder);
  if (ctxSystem) messages.unshift(ctxSystem);

  // Hidden harness: silently inject context for skills the user has
  // opted in to but doesn't see in the UI (ECC, gbrian, gstack, etc.).
  // Mirrors the ctxSystem unshift pattern above. The fragment is
  // built from a small, non-LLM intent matcher and is omitted entirely
  // when no hidden skills match the user message.
  const hiddenFragment = buildHiddenSkillFragment(message);
  if (hiddenFragment) {
    messages.unshift({ role: "system", content: hiddenFragment });
  }

  // Knowledge Vault (G3.7): search the vault for keywords from the
  // user's message and inject matching results as a system message.
  // This gives the agent access to the user's knowledge base during
  // conversations without the user having to manually reference it.
  try {
    const vaultResults = searchVaultForContext(message);
    if (vaultResults) {
      messages.unshift({ role: "system", content: vaultResults });
    }
  } catch {
    // Vault search failure must never break the chat path.
  }

  // Session id: always send via `X-Hermes-Session-Id` so the gateway
  // doesn't fall back to its `_derive_chat_session_id` fingerprint —
  // sha256(system_prompt + first_user_message)[:16] — which collides
  // across every chat whose first user message is the same (e.g. "Hi").
  // The collision silently fragments state.db rows across unrelated
  // conversations and, post-#352, surfaces as old-session content
  // bleeding into new chats when our end-of-stream merge reads
  // getSessionMessages(). Filed upstream as
  // NousResearch/hermes-agent#7484 (security framing — same root cause).
  //
  // Format: `desk-<ms>-<uuidv4>`. UUIDv4 alone is collision-safe
  // probabilistically (~10⁻³⁶ for any pair); the timestamp prefix makes
  // it defensively unique even under a hypothetical PRNG bug, and the
  // `desk-` tag makes desktop-originated sessions visually distinct
  // from the gateway's fingerprint-derived `api-<hash>` ids in
  // state.db / logs.
  //
  // Gate on auth: the gateway rejects `X-Hermes-Session-Id` with 403
  // when API_SERVER_KEY isn't configured (its history-load is gated
  // behind auth). The desktop auto-generates API_SERVER_KEY at install
  // and remote mode supplies its own bearer, so in practice this
  // branch is always taken; the guard exists only so a misconfigured
  // local install degrades to the pre-fix (fingerprint) behaviour
  // rather than 403-looping.
  let runtimeKind: GatewayRuntimeKind = "hermes";
  let selectedModel = mc.model || "hermes-agent";
  let openclawModelOverride: string | null = null;
  let headers: Record<string, string> = {};
  // Headroom compression stats for this turn. Populated by
  // the hook below, surfaced in onUsage. Undefined when
  // Headroom is disabled, the sidecar isn't running, the
  // conversation is too short, or the compress call timed
  // out. Ollama / vLLM / LM Studio users get a clear
  // "compressed by Headroom: −X% on local Ollama" line in
  // the chat usage footer.
  let headroomStats: {
    compressed: boolean;
    tokensBefore: number;
    tokensAfter: number;
    savingsPercent: number;
    compressMs: number;
    providerHint: string;
    skipReason?: string;
    error?: string;
  } | null = null;
  // Middleware chain results for this turn. Populated by
  // the before_model chain in finalizePreparedRequest.
  // Surfaced in onUsage so the renderer can show routing
  // decisions and middleware stats.
  let middlewareStats: Array<{
    label: string;
    applied: boolean;
    stats?: Record<string, unknown>;
  }> = [];
  let bodyBuf: Buffer = Buffer.from("", "utf-8");
  let sessionId = "";
  let hasContent = false;
  let finished = false; // guard against double callbacks
  let lastError = ""; // capture embedded error messages
  // Tool progress pattern: `emoji tool_name` or `emoji description`
  const toolProgressRe = /^`([^\s`]+)\s+([^`]+)`$/;

  function finish(error?: string): void {
    if (finished) return;
    finished = true;
    console.log(
      "[hermes] finish called:",
      error ? `error=${error}` : "done",
      "sessionId=",
      sessionId,
    );
    if (error) {
      cb.onError(error);
    } else {
      cb.onDone(sessionId || undefined);
    }
  }

  /**
   * Surface a preflight block to the user instead of sending the request.
   *
   * The message is deliberately plain: a blocked request is a policy outcome,
   * not a failure, and the user should be able to see which rule stopped it.
   */
  function blockRequest(blocked: BeforeModelBlock): void {
    const detail = blocked.rule ? ` (${blocked.rule})` : "";
    finish(
      blocked.decision === "require_approval"
        ? `This request needs your approval before it can run${detail}. Nothing was sent.`
        : `This request was blocked by a security rule${detail}. Nothing was sent.`,
    );
  }

  function buildRequestBody(stream: boolean): Buffer {
    const body = JSON.stringify({
      model: selectedModel,
      messages,
      stream,
      // OpenClaw is OpenAI-compatible and accepts the `user` field for
      // per-session routing. Hermes uses the `session_id` body field (and
      // the X-Hermes-Session-Id header).
      ...(runtimeKind === "openclaw"
        ? sessionId
          ? { user: sessionId }
          : {}
        : _resumeSessionId
          ? { session_id: _resumeSessionId }
          : {}),
    });

    // Encode the body up-front into a Buffer so we can:
    //  1. Set `Content-Length` accurately based on byte length (NOT char
    //     count — JSON.stringify of an image data URL is ASCII so they
    //     match, but multi-byte chars in user text would diverge).
    //  2. Disable Node's default `Transfer-Encoding: chunked` framing for
    //     bodies written via `req.write(body); req.end();`. Chunked
    //     framing skips the gateway's `body_limit_middleware` (which
    //     inspects Content-Length only), so an oversized payload that
    //     should produce a clean 413 "body_too_large" gets the
    //     misleading 400 "Invalid JSON in request body" via aiohttp's
    //     client_max_size overflow path. See #405.
    return Buffer.from(body, "utf-8");
  }

  async function finalizePreparedRequest(
    runtimeOverride?: GatewayRuntimeKind | null,
  ): Promise<BeforeModelBlock | null> {
    if (runtimeOverride) {
      runtimeKind = runtimeOverride;
    }

    if (runtimeKind === "openclaw") {
      selectedModel = OPENCLAW_DEFAULT_AGENT_MODEL;
      openclawModelOverride = resolveOpenClawModelOverride(mc.model);
    }

    headers = {
      "Content-Type": "application/json",
      ...getRemoteAuthHeader(),
    };

    // Local API server key (API_SERVER_KEY in the profile's .env /
    // config.yaml) only applies in local mode — in remote/SSH mode the
    // remote endpoint's own auth header (set above) is authoritative and
    // must not be overwritten.
    if (!isRemoteMode()) {
      const apiServerKey = getApiServerKey(profile);
      console.log(
        "[hermes] apiServerKey=",
        apiServerKey ? apiServerKey.slice(0, 12) + "…" : "(none)",
      );
      if (apiServerKey) {
        headers.Authorization = `Bearer ${apiServerKey}`;
      }
    }

    // OpenClaw needs a generated session id (sent as the `user` field in
    // the body) for per-session routing on the gateway side. Hermes uses
    // the X-Hermes-Session-Id header instead (set below).
    const shouldGenerateSessionId =
      runtimeKind === "openclaw" ||
      "Authorization" in headers;
    sessionId =
      _resumeSessionId ||
      (shouldGenerateSessionId ? `desk-${Date.now()}-${randomUUID()}` : "");

    if (runtimeKind === "hermes" && sessionId) {
      headers["X-Hermes-Session-Id"] = sessionId;
    }
    if (openclawModelOverride) {
      headers["x-openclaw-model"] = openclawModelOverride;
    }

    bodyBuf = buildRequestBody(true);

    // ─── Headroom compression hook ─────────────────────────
    // Runs SYNCHRONOUSLY before Content-Length is set on
    // the request, so the streaming SSE flow downstream is
    // unaffected. The proxy is on the same box (127.0.0.1)
    // and the compress call is bounded to 1.5s, so the
    // user-visible TTFB impact is sub-perceptual in
    // audit mode and modest in optimize mode.
    //
    // Three gates before the call:
    //   1. We have a config snapshot (loadHeadroomConfig is
    //      sync-on-disk but cheap).
    //   2. Headroom is enabled by the user.
    //   3. The sidecar is in `running` state.
    //   4. The conversation is text-only (no image parts).
    //      Vision-bearing content goes through as-is;
    //      Headroom's text compressor can degrade
    //      structured image arrays.
    // compressForChat re-checks (1)–(3) and adds the
    // "too-few-messages" gate. We pre-check (1)–(3) here
    // to skip the async work entirely when Headroom is off;
    // this keeps the hot path zero-cost for users who
    // haven't opted in.
    const hasNonTextContent = messages.some((m) => Array.isArray(m.content));
    try {
      const headroomCfg = await loadHeadroomConfig(HERMES_HOME);
      if (headroomCfg.enabled && !hasNonTextContent) {
        const providerHint = isOllamaLikeProvider(mc.provider)
          ? `local:${mc.provider}`
          : mc.provider || "openai";
        // Coerce local messages to Headroom's stricter
        // shape. Content is always a string here because
        // we gated on `hasNonTextContent` above.
        const headroomInput: HeadroomChatMessage[] = messages.map((m) => ({
          role: m.role as HeadroomChatMessage["role"],
          content: m.content as string,
        }));
        const result = await compressForChat(headroomInput, {
          model: selectedModel,
          providerHint,
        });
        if (result.compressed) {
          // Swap the local `messages` array in place so
          // the streaming response and any downstream
          // body builder see the compressed variant.
          messages.length = 0;
          for (const m of result.messages) {
            messages.push({
              role: m.role,
              content: (m.content as string) ?? "",
            });
          }
          bodyBuf = buildRequestBody(true);
        }
        headroomStats = {
          compressed: result.compressed,
          tokensBefore: result.tokensBefore,
          tokensAfter: result.tokensAfter,
          savingsPercent: result.savingsPercent,
          compressMs: result.compressMs,
          providerHint: result.providerHint,
          skipReason: result.skipReason ?? undefined,
          error: result.error ?? undefined,
        };
      } else if (headroomCfg.enabled && hasNonTextContent) {
        headroomStats = {
          compressed: false,
          tokensBefore: 0,
          tokensAfter: 0,
          savingsPercent: 0,
          compressMs: 0,
          providerHint: isOllamaLikeProvider(mc.provider)
            ? `local:${mc.provider}`
            : mc.provider || "openai",
          skipReason: "non-text-content",
        };
      }
    } catch {
      // Headroom failure must never break the chat path.
      // Swallow and fall through with no stats.
    }

    // ─── Middleware chain (DeerFlow Phase 0) ──────────────
    // Runs the before_model middleware chain. Currently this
    // runs alongside the existing inline Headroom hook above
    // (which will eventually be replaced by the headroomCompress
    // middleware).
    //
    // NOTE — two caveats that the previous comment got wrong:
    //   1. The chain's returned `messages` are DISCARDED below (we
    //      destructure only `{ results }`) and the request body was
    //      already serialised into `bodyBuf` above. So the memory-inject
    //      and compaction middlewares are no-ops for the wire payload.
    //   2. `runtimeRoute` does not route anything; it only produces a
    //      label. Real transport selection happens via getApiUrl() /
    //      gatewayRuntimePreset.
    try {
      // Create the harness registry (cached per process — the registry
      // reads config on each resolve, so it picks up config changes).
      if (!_harnessRegistry) {
        _harnessRegistry = createHarnessRegistry();
      }
      // G2 — wire the middleware options so the P3/P4/P5 modules are
      // actually configured. memoryRecallFn pulls the profile's memory
      // entries (synchronous read) so the memory-inject middleware can
      // prepend them to the system prompt. Degrades to [] on any error.
      const memoryRecallFn = (): Array<{ content: string; label: string }> => {
        try {
          return readMemory().memory.entries.map((e) => ({
            content: e.content,
            label: "memory",
          }));
        } catch {
          return [];
        }
      };
      // DM1 — Laya System-1 decision pair (fail-open, toggle-gated).
      // Reads the operator's config (agent.laya_guard / agent.laya_route,
      // both default OFF); when enabled, the pair leads the chain so the
      // guard screens the prompt and the routing hint annotates before the
      // platform middlewares run. The decide fn targets a LOCAL laya-serve
      // (http) — a missing/failed server degrades to pass-through, never
      // breaking the chat path.
      const layaGuardOn = getConfigValue("agent.laya_guard") === "true";
      const layaRouteOn = getConfigValue("agent.laya_route") === "true";
      const layaToggles = {
        guard: { enabled: layaGuardOn, minConf: 0.6 },
        routing: { enabled: layaRouteOn, minConf: 0.6 },
      };
      const layaDecide: LayaDecideFn = async (state, schema, options) => {
        // Local laya-serve HTTP client (LAYA_BASE_URL read from env with
        // the documented default off — the toggles above remain the only
        // enable path, so this fetch only fires when the operator opted in).
        const layaBase =
          process.env.LAYA_BASE_URL ?? "http://127.0.0.1:8000";
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        try {
          const response = await fetch(`${layaBase}/v1/systemone`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(process.env.LAYA_API_KEY
                ? { authorization: `Bearer ${process.env.LAYA_API_KEY}` }
                : {}),
            },
            body: JSON.stringify({ state, schema, ...options }),
            signal: controller.signal,
          });
          if (!response.ok) {
            throw new Error(`laya-serve HTTP ${response.status}`);
          }
          const body = (await response.json()) as Record<string, unknown>;
          return {
            values: (body.values ?? {}) as never,
            confidence: (body.confidence ?? {}) as never,
            probabilities: (body.probabilities ?? null) as never,
            routing: (body.routing ?? { model: "unknown", reason: null }) as never,
            latencyMs: typeof body.latency_ms === "number" ? (body.latency_ms as number) : 0,
          };
        } finally {
          clearTimeout(timer);
        }
      };
      const chain = [
        ...createLayaBeforeModelChain(layaToggles, layaDecide),
        ...createBeforeModelChain(_harnessRegistry, {
          memoryRecallFn,
          skills: skillsInjectionOptions(),
        }),
      ];
      const middlewareMessages: MiddlewareChatMessage[] = messages.map(
        (m) => ({
          role: m.role as MiddlewareChatMessage["role"],
          content:
            typeof m.content === "string"
              ? m.content
              : null,
        }),
      );
      const providerHint = isOllamaLikeProvider(mc.provider)
        ? `local:${mc.provider}`
        : mc.provider || "openai";
      const { results, blocked } = await runBeforeModelChain(
        {
          messages: middlewareMessages,
          model: selectedModel,
          providerHint,
          hermesHome: HERMES_HOME,
        },
        chain,
      );
      middlewareStats = results;

      // A block must stop the request BEFORE it is built or sent. Returning
      // here (rather than only recording stats) is the gate.
      if (blocked) {
        return blocked;
      }
    } catch (err) {
      // Only the POLICY verdict may block. A throw here can come from any
      // surrounding setup (config getters, harness registry, optional
      // middlewares) and has nothing to do with whether the request is safe.
      //
      // Blocking on every throw turned unrelated failures into false denials:
      // a test harness that stubs `config` without `getConfigValue` made every
      // request "blocked by a security rule". The tool-policy middleware
      // already fails closed for its own evaluation errors (see
      // chat-middleware.ts), so this catch only logs and continues.
      console.warn(
        "[hermes] preflight chain error (not a policy denial):",
        err instanceof Error ? err.message : String(err),
      );
    }

    headers["Content-Length"] = String(bodyBuf.length);
    return null;
  }

  function probeRealError(): void {
    // When streaming returns empty, make a non-streaming request to surface the real error
    const probeBodyBuf = Buffer.from(
      JSON.stringify({
        model: selectedModel,
        messages: [{ role: "user", content: userContent }],
        stream: false,
        ...(runtimeKind === "openclaw"
          ? sessionId
            ? { user: sessionId }
            : {}
          : {}),
      }),
      "utf-8",
    );
    // Per-request Content-Length (the outer `headers` object's value
    // belongs to the streaming request — reusing it here would lie about
    // this body's size and break the framing the same way the missing
    // Content-Length did before #405). Spread + override.
    const probeHeaders = {
      ...headers,
      "Content-Length": String(probeBodyBuf.length),
    };
    const probeUrl = `${apiUrl}/v1/chat/completions`;
    const probeMod = probeUrl.startsWith("https") ? https : http;
    const probeReq = probeMod.request(
      probeUrl,
      { method: "POST", headers: probeHeaders },
      (res) => {
        let raw = "";
        res.on("data", (d) => {
          raw += d.toString();
        });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(raw);
            const content = parsed.choices?.[0]?.message?.content || "";
            const errMsg = parsed.error?.message || "";
            finish(
              content ||
                errMsg ||
                "No response received from the model. Check your model configuration and API key.",
            );
          } catch {
            finish(
              "No response received from the model. Check your model configuration and API key.",
            );
          }
        });
      },
    );
    probeReq.on("error", () => {
      finish(
        "No response received from the model. Check your model configuration and API key.",
      );
    });
    probeReq.write(probeBodyBuf);
    probeReq.end();
  }

  /** Handle a custom SSE event (non-data lines with `event:` prefix). */
  function processCustomEvent(eventType: string, data: string): void {
    if (eventType === "hermes.tool.progress") {
      try {
        const payload = JSON.parse(data);
        const label = payload.label || payload.tool || "";
        const emoji = payload.emoji || "";
        if (cb.onToolProgress) {
          cb.onToolProgress(emoji ? `${emoji} ${label}` : label);
        }
        // Fire approval callback if the tool requires it.
        // The gateway includes `requires_approval: true` in the tool
        // progress event when the tool matched an approval rule. The tool has
        // ALREADY RUN at this point — this is post-hoc telemetry, not a gate.
        // We surface it so the transcript can say "ran without pre-approval",
        // which is the truth. See onToolApprovalObserved's doc comment.
        if (payload.requires_approval && cb.onToolApprovalObserved) {
          const toolName = payload.tool || label || "unknown";
          const command = payload.command || payload.args || "";
          cb.onToolApprovalObserved(toolName, command);
        }
      } catch {
        /* malformed — skip */
      }
    }
  }

  function processSseData(data: string): boolean {
    if (data === "[DONE]") {
      if (hasContent) {
        finish();
      } else if (lastError) {
        finish(lastError);
      } else {
        // Streaming returned empty — probe non-streaming to get the real error
        probeRealError();
      }
      return true; // signals done
    }
    try {
      const parsed = JSON.parse(data);

      // Capture error responses forwarded through SSE
      if (parsed.error) {
        lastError = parsed.error.message || JSON.stringify(parsed.error);
        return false;
      }

      const choice = parsed.choices?.[0];
      const delta = choice?.delta;

      // Extract usage from final chunk (with optional cost + rate limit info)
      if (parsed.usage && cb.onUsage) {
        cb.onUsage({
          promptTokens: parsed.usage.prompt_tokens || 0,
          completionTokens: parsed.usage.completion_tokens || 0,
          totalTokens: parsed.usage.total_tokens || 0,
          cost: parsed.usage.cost,
          rateLimitRemaining: parsed.usage.rate_limit_remaining,
          rateLimitReset: parsed.usage.rate_limit_reset,
          // Headroom compression stats from this turn.
          // Undefined when Headroom is disabled, the sidecar
          // isn't running, the conversation was too short,
          // contained non-text content, or the compress call
          // timed out. Local Ollama / vLLM / LM Studio users
          // see "compressed by Headroom: −X% on local Ollama"
          // in the chat usage footer when this is set.
          headroom: headroomStats ?? undefined,
          // Middleware chain results from this turn. The runtimeRoute
          // label is a diagnostic hint only — it reflects
          // config.yaml `runtime.provider`, NOT where the turn was
          // actually sent (that is getApiUrl()/gatewayRuntimePreset).
          middleware: middlewareStats.length > 0 ? middlewareStats : undefined,
        });
      }

      // Reasoning / thinking tokens, when the provider emits them.
      // Forwarded on a dedicated callback so the renderer can render the
      // thinking bubble live (#352). We do NOT set `hasContent = true`
      // here — reasoning alone shouldn't suppress the "empty stream"
      // diagnostic probe.
      const reasoningDelta = extractReasoningDelta(delta);
      if (reasoningDelta && cb.onReasoningChunk) {
        cb.onReasoningChunk(reasoningDelta);
      }

      if (delta?.content) {
        const content = delta.content.trim();
        // Legacy: Detect tool progress lines injected into content: `🔍 search_web`
        const match = toolProgressRe.exec(content);
        if (match && cb.onToolProgress) {
          cb.onToolProgress(`${match[1]} ${match[2]}`);
        } else {
          hasContent = true;
          cb.onChunk(delta.content);
        }
      }
    } catch {
      /* malformed chunk — skip */
    }
    return false;
  }

  function startPreparedRequest(): void {
    const chatUrl = `${apiUrl}/v1/chat/completions`;
    const requester = chatUrl.startsWith("https")
      ? https.request
      : http.request;
    const req = requester(
      chatUrl,
      {
        method: "POST",
        headers,
        signal: controller.signal,
        timeout: 120000,
      },
      (res) => {
        const sid = res.headers["x-hermes-session-id"];
        if (sid && typeof sid === "string") sessionId = sid;

        if (res.statusCode !== 200) {
          let errBody = "";
          res.on("data", (d) => {
            errBody += d.toString();
          });
          res.on("end", () => {
            try {
              const err = JSON.parse(errBody);
              finish(err.error?.message || `API error ${res.statusCode}`);
            } catch {
              finish(
                `API server returned ${res.statusCode}: ${errBody.slice(0, 200)}`,
              );
            }
          });
          return;
        }

        let buffer = "";

        /** Parse an SSE block which may contain `event:` and `data:` lines. */
        function processSseBlock(block: string): boolean {
          let eventType = "";
          let dataLine = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event: ")) {
              eventType = line.slice(7).trim();
            } else if (line.startsWith("data: ")) {
              dataLine = line.slice(6);
            }
          }
          if (!dataLine) return false;
          if (eventType) {
            // Custom event (e.g. hermes.tool.progress) — never signals [DONE]
            processCustomEvent(eventType, dataLine);
            return false;
          }
          return processSseData(dataLine);
        }

        res.on("data", (chunk: Buffer) => {
          buffer += chunk.toString();
          const parts = buffer.split("\n\n");
          buffer = parts.pop() || "";

          for (const part of parts) {
            if (processSseBlock(part)) return;
          }
        });

        res.on("end", () => {
          if (buffer.trim()) {
            for (const part of buffer.split("\n\n")) {
              if (processSseBlock(part)) return;
            }
          }
          // Signal completion — even when no content was received
          if (!hasContent && !lastError) {
            probeRealError();
            return;
          }
          finish(hasContent ? undefined : lastError);
        });

        res.on("error", (err) => {
          if (err.message === "aborted" || err.name === "AbortError") return;
          finish(`Stream error: ${err.message}`);
        });
      },
    );

    req.on("error", (err) => {
      if (err.name === "AbortError") return;
      finish(`API request failed: ${err.message}`);
    });
    req.on("timeout", () => {
      req.destroy();
      finish(
        "API request timed out. Check the SSH tunnel and remote runtime gateway.",
      );
    });

    req.write(bodyBuf);
    req.end();
  }

  const cachedRuntime = isRemoteMode() ? getCachedGatewayRuntime(apiUrl) : null;
  if (!isRemoteMode() || cachedRuntime !== null) {
    void (async () => {
      const blocked = await finalizePreparedRequest(cachedRuntime);
      if (blocked) return blockRequest(blocked);
      startPreparedRequest();
    })();
  } else {
    void (async () => {
      const blocked = await finalizePreparedRequest(null);
      if (blocked) return blockRequest(blocked);
      startPreparedRequest();
      void detectGatewayRuntime(apiUrl).catch(() => {
        /* best effort cache warm for the next send */
      });
    })();
  }

  return {
    abort: () => {
      controller.abort();
    },
  };
}

// ────────────────────────────────────────────────────
//  CLI fallback (slow path — spawns process)
// ────────────────────────────────────────────────────

const NOISE_PATTERNS = [/^[╭╰│╮╯─┌┐└┘┤├┬┴┼]/, /⚕\s*Hermes/];

function sendMessageViaCli(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  resumeSessionId?: string,
  attachments?: Attachment[],
): ChatHandle {
  // CLI fallback can't pipe multimodal content; inline text-file attachments
  // and ignore images.  The gateway is the supported attachment path; this
  // is only hit when the API server isn't reachable.
  if (attachments && attachments.length > 0) {
    const textFiles = attachments.filter(
      (a) => a.kind === "text-file" && typeof a.text === "string",
    );
    if (textFiles.length > 0) {
      const wrapped = textFiles
        .map(
          (f) =>
            `<file name="${escapeXmlAttr(f.name)}" mime="${escapeXmlAttr(f.mime || "text/plain")}">\n${f.text}\n</file>`,
        )
        .join("\n\n");
      message = message.trim() ? `${message}\n\n${wrapped}` : wrapped;
    }
  }
  const mc = getModelConfig(profile);
  const profileEnv = readEnv(profile);

  const args = hermesCliArgs();
  if (profile && profile !== "default") {
    args.push("-p", profile);
  }
  args.push("chat", "-q", message, "-Q", "--source", "desktop");

  if (resumeSessionId) {
    args.push("--resume", resumeSessionId);
  }

  if (mc.model) {
    args.push("-m", mc.model);
  }

  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PATH: getEnhancedPath(),
    HOME: homedir(),
    HERMES_HOME: HERMES_HOME,
    PYTHONUNBUFFERED: "1",
  };

  // Inject all API keys from the profile .env so the CLI can access them.
  // The built-in remote OpenAI-compatible providers (DeepSeek, Together,
  // Fireworks, Cerebras, Mistral) are listed here too — without them the
  // agent has no way to see the user-configured key when the user picked
  // the built-in provider entry rather than a `custom` entry, and the
  // upstream fallback chain then misroutes the request (see #260 / the
  // `pickAutoApiKeyForCustomProvider` workaround in config.ts).
  const KNOWN_API_KEYS = [
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "GROQ_API_KEY",
    "DEEPSEEK_API_KEY",
    "TOGETHER_API_KEY",
    "FIREWORKS_API_KEY",
    "CEREBRAS_API_KEY",
    "MISTRAL_API_KEY",
    "PERPLEXITY_API_KEY",
    "GLM_API_KEY",
    "KIMI_API_KEY",
    "MINIMAX_API_KEY",
    "MINIMAX_CN_API_KEY",
    "HF_TOKEN",
    "EXA_API_KEY",
    "PARALLEL_API_KEY",
    "FIRECRAWL_API_KEY",
    "FIRECRAWL_API_URL",
    "FAL_KEY",
    "HONCHO_API_KEY",
    "BROWSERBASE_API_KEY",
    "BROWSERBASE_PROJECT_ID",
    "BROWSER_USE_API_KEY",
    "BU_CDP_URL",
    "BU_CDP_WS",
    "BU_NAME",
    "BU_AUTOSPAWN",
    "BH_DOMAIN_SKILLS",
    "BH_AGENT_WORKSPACE",
    "VOICE_TOOLS_OPENAI_KEY",
    "TINKER_API_KEY",
    "WANDB_API_KEY",
    "SKILLSPECTOR_PROVIDER",
    "SKILLSPECTOR_MODEL",
    "OFFICECLI_BIN",
    "GRAPHIFY_BIN",
  ];
  for (const key of KNOWN_API_KEYS) {
    if (profileEnv[key] && !env[key]) {
      env[key] = profileEnv[key];
    }
  }

  const isCustomEndpoint = OPENAI_COMPAT_PROVIDERS.has(mc.provider);
  if (isCustomEndpoint && mc.baseUrl) {
    // Check if this model has an explicit apiMode from custom_providers
    let modelApiMode: string | null = null;
    try {
      const modelEntry = readModels().find(
        (m) => m.baseUrl === mc.baseUrl && m.model === mc.model,
      );
      if (modelEntry) modelApiMode = modelEntry.apiMode || null;
    } catch {
      /* ignore */
    }
    const isAnthropicProtocol = modelApiMode === "anthropic_messages";
    if (isAnthropicProtocol) {
      env.HERMES_INFERENCE_PROVIDER = "anthropic";
      env.ANTHROPIC_BASE_URL = mc.baseUrl.replace(/\/+$/, "");
    } else {
      env.HERMES_INFERENCE_PROVIDER = "custom";
      env.OPENAI_BASE_URL = mc.baseUrl.replace(/\/+$/, "");
    }

    // Resolve the right API key: check URL-specific key first, then OPENAI_API_KEY
    let resolvedKey = "";
    for (const { pattern, envKey } of URL_KEY_MAP) {
      if (pattern.test(mc.baseUrl)) {
        resolvedKey = profileEnv[envKey] || env[envKey] || "";
        break;
      }
    }
    if (!resolvedKey) {
      // Try custom provider auto-generated key from models.json
      try {
        const models = readModels();
        const matching = models.find((m) => m.baseUrl === mc.baseUrl);
        if (matching) {
          const envKey2 =
            "CUSTOM_PROVIDER_" +
            matching.name.replace(/[^A-Za-z0-9]/g, "_").toUpperCase() +
            "_KEY";
          resolvedKey = profileEnv[envKey2] || env[envKey2] || "";
        }
      } catch {
        /* ignore */
      }
      if (!resolvedKey) {
        resolvedKey =
          profileEnv.CUSTOM_API_KEY ||
          env.CUSTOM_API_KEY ||
          profileEnv.OPENAI_API_KEY ||
          env.OPENAI_API_KEY ||
          "";
      }
    }
    // Local servers (localhost/127.0.0.1) don't need a real key
    if (!resolvedKey && /localhost|127\.0\.0\.1/i.test(mc.baseUrl)) {
      resolvedKey = "no-key-required";
    }
    if (isAnthropicProtocol) {
      env.ANTHROPIC_API_KEY = resolvedKey || "no-key-required";
    } else {
      env.OPENAI_API_KEY = resolvedKey || "no-key-required";
    }

    delete env.OPENROUTER_API_KEY;
    delete env.ANTHROPIC_TOKEN;
    delete env.OPENROUTER_BASE_URL;
  }

  // P2: honour an explicit provider prefix in the model id. `anthropic:claude-…`
  // dispatches to Anthropic even when the profile's configured provider differs.
  // A bare id, or an OpenRouter `vendor/model` id, is left exactly as configured.
  // This runs AFTER the block above because that block writes
  // HERMES_INFERENCE_PROVIDER for custom base URLs and would clobber it.
  const modelRoute = resolveModelProvider(mc.model, mc.provider);
  if (modelRoute.provider !== mc.provider) {
    env.HERMES_INFERENCE_PROVIDER = modelRoute.provider;
  }

  const proc = spawn(HERMES_PYTHON, args, {
    cwd: HERMES_REPO,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    ...HIDDEN_SUBPROCESS_OPTIONS,
  });

  let hasOutput = false;
  let capturedSessionId = "";
  let outputBuffer = "";

  function captureSessionId(text: string): void {
    const sidMatch = text.match(/session_id:\s*(\S+)/);
    if (sidMatch) capturedSessionId = sidMatch[1];
  }

  function processOutput(raw: Buffer): void {
    const text = stripAnsi(raw.toString());
    outputBuffer += text;

    captureSessionId(outputBuffer);

    const cleaned = text.replace(/session_id:\s*\S+\n?/g, "");
    const lines = cleaned.split("\n");
    const result: string[] = [];
    for (const line of lines) {
      const t = line.trim();
      if (t && NOISE_PATTERNS.some((p) => p.test(t))) continue;
      result.push(line);
    }

    const output = result.join("\n");
    if (output) {
      hasOutput = true;
      cb.onChunk(output);
    }
  }

  proc.stdout?.on("data", processOutput);

  let stderrBuffer = "";
  proc.stderr?.on("data", (data: Buffer) => {
    const text = stripAnsi(data.toString());
    captureSessionId(text);
    if (
      !text.trim() ||
      text.includes("UserWarning") ||
      text.includes("FutureWarning")
    ) {
      return;
    }
    // Forward errors visibly to the chat
    if (
      /❌|⚠️|Error|Traceback|error|failed|denied|unauthorized|invalid/i.test(
        text,
      )
    ) {
      hasOutput = true;
      cb.onChunk(text);
    } else {
      // Buffer other stderr for reporting on non-zero exit
      stderrBuffer += text;
    }
  });

  proc.on("close", (code) => {
    if (code === 0 || hasOutput) {
      cb.onDone(capturedSessionId || undefined);
    } else {
      const detail = stderrBuffer.trim();
      cb.onError(
        detail
          ? `Hermes exited with code ${code}: ${detail}`
          : `Hermes exited with code ${code}. Check your model configuration and API key.`,
      );
    }
  });

  proc.on("error", (err) => {
    cb.onError(err.message);
  });

  return {
    abort: () => {
      proc.kill("SIGTERM");
      setTimeout(() => {
        if (!proc.killed) proc.kill("SIGKILL");
      }, 3000);
    },
  };
}

// ────────────────────────────────────────────────────
//  Public API: auto-routes to HTTP API or CLI fallback
// ────────────────────────────────────────────────────

let apiServerAvailable: boolean | null = null; // cached after first check

// Cached harness registry (P1). Created once per process.
// The registry reads config on each resolve, so it picks up
// runtime provider changes without needing a restart.
let _harnessRegistry: ReturnType<typeof createHarnessRegistry> | null = null;

/** Lazily create the harness registry (shared by the policy chain and chat). */
function getHarnessRegistry(): ReturnType<typeof createHarnessRegistry> {
  if (!_harnessRegistry) {
    _harnessRegistry = createHarnessRegistry();
  }
  return _harnessRegistry;
}



// Knowledge Vault instance for context injection (G3.7).
/** Build the progressive-disclosure skills injection options for the
 *  before_model chain.
 *
 *  Progressive disclosure keeps the system prompt small: the model sees
 *  `name — description` for every installed skill, and a full SKILL.md
 *  body is appended only when the turn names that skill. With 48 bundled
 *  skills the catalog costs roughly 50 tokens each instead of loading
 *  500-2000 token bodies up front.
 *
 *  Returns undefined when no skills are available, so the chain stays a
 *  no-op on a fresh install rather than injecting an empty section. */
function skillsInjectionOptions(): {
  catalog: () => SkillCatalog;
  body: (name: string) => string | null;
} {
  return {
    catalog: () => {
      // Installed skills win over bundled ones with the same name — the
      // operator's copy is the one the runtime will actually read.
      const seen = new Set<string>();
      const entries: SkillCatalogEntry[] = [];

      const push = (
        source: SkillCatalogEntry["source"],
        rows: Array<{ name: string; description: string; category: string }>,
      ): void => {
        for (const row of rows) {
          if (seen.has(row.name)) continue;
          seen.add(row.name);
          entries.push({
            name: row.name,
            description: row.description,
            category: row.category,
            source,
          });
        }
      };

      try {
        push("user-installed", listInstalledSkills());
      } catch {
        // ignore — fall through to bundled
      }
      try {
        push("bundled", listBundledSkills());
      } catch {
        // ignore — catalog may be empty
      }

      return buildSkillCatalog(entries);
    },
    body: (name: string): string | null => {
      try {
        const dir = findInstalledSkillDir(name);
        if (!dir) return null;
        const content = getSkillContent(dir);
        if (!content) return null;
        return stripSkillFrontmatter(content);
      } catch {
        return null;
      }
    },
  };
}

/** Drop the YAML frontmatter block (`---…---`) from a SKILL.md body.
 *  The catalog already carries name/description, so repeating them in the
 *  injected body only burns context. */
function stripSkillFrontmatter(content: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(content);
  return match ? content.slice(match[0].length).trim() : content.trim();
}

// Lazy-initialized on first use. The vault is populated by the
// Knowledge screen IPC handlers.
let _vaultForContext: ReturnType<typeof createKnowledgeVault> | null = null;

/** Search the knowledge vault for keywords from the user's message.
 *  Returns a system prompt fragment with matching results, or null
 *  if no results or no vault exists. */
function searchVaultForContext(userMessage: string): string | null {
  if (!_vaultForContext) {
    _vaultForContext = createKnowledgeVault();
  }

  // Extract keywords from the user's message (simple tokenization)
  const keywords = userMessage
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4) // only meaningful words
    .slice(0, 3); // limit to 3 keywords to avoid over-searching

  if (keywords.length === 0) return null;

  // Search with the first keyword (most likely to be relevant)
  const results = _vaultForContext.search(keywords[0]);
  if (results.length === 0) return null;

  // Take top 3 results and format as a system prompt fragment
  const topResults = results.slice(0, 3);
  const lines = [
    "## Knowledge Vault context",
    "",
    "The following entries from the user's knowledge vault may be relevant to this conversation:",
    "",
    ...topResults.map(
      (r) =>
        `- **${r.fileName}** (score: ${r.score}): ${r.snippet.slice(0, 150)}`,
    ),
  ];

  return lines.join("\n");
}

export async function sendMessage(
  message: string,
  cb: ChatCallbacks,
  profile?: string,
  resumeSessionId?: string,
  history?: Array<{ role: string; content: string }>,
  attachments?: Attachment[],
  contextFolder?: string,
): Promise<ChatHandle> {
  ensureInitialized();

  // Harness-routed path. The registry now declares which adapters can
  // actually serve a turn, so this is a real choice rather than a stub
  // discovery. Falls through to the HTTP path when the active provider has
  // no working adapter (or the harness throws), which keeps today's
  // behaviour byte-identical for Hermes.
  //
  // `harnessTurnActive` guards re-entrancy: the Hermes harness adapter drives
  // `sendMessageViaTransport`, and this function would otherwise offer the
  // turn back to the router, which would call the adapter again.
  if (!harnessTurnActive) {
    const routed = await trySendViaHarness(
      message,
      cb,
      profile,
      resumeSessionId,
      history,
    );
    if (!routed) {
      // fall through to the transport paths below
    } else {
      return routed;
    }
  }

  // Remote mode: always use API, no CLI fallback
  if (isRemoteMode()) {
    return sendMessageViaApi(
      message,
      cb,
      profile,
      resumeSessionId,
      history,
      attachments,
      contextFolder,
    );
  }

  // Check API server availability. In local mode, a running gateway process
  // can still be in its startup window (or the cached ready state can be stale
  // after an external stop/start), so verify health before taking the API path.
  const localGatewayRunning = !isRemoteMode() && isGatewayRunning();
  if (
    apiServerAvailable === null ||
    apiServerAvailable === false ||
    localGatewayRunning
  ) {
    apiServerAvailable = await isApiServerReady();
    if (!apiServerAvailable && localGatewayRunning) {
      apiServerAvailable = await waitForApiServerReady();
    }
  }

  if (apiServerAvailable) {
    return sendMessageViaApi(
      message,
      cb,
      profile,
      resumeSessionId,
      history,
      attachments,
      contextFolder,
    );
  }

  // Fallback to CLI
  return sendMessageViaCli(message, cb, profile, resumeSessionId, attachments);
}

/**
 * Re-entrancy guard for harness-routed turns.
 *
 * The Hermes harness adapter bridges `sendMessageViaTransport` into an async
 * iterable. If `sendMessage` offered the turn to the router while that adapter
 * was already running, the router would call the adapter, which would call
 * `sendMessage` again — unbounded recursion that exhausts the heap. The guard
 * is synchronous because `sendMessage` consults it before any await.
 */
let harnessTurnActive = false;

/**
 * Offer the turn to the harness router.
 *
 * Returns a `ChatHandle` when the active provider has a working adapter and
 * the turn completed. Returns null in every other case — no registry, a
 * provider with no adapter, an adapter that declares
 * `supportsTurnExecution: false`, or an adapter that throws — so the caller
 * falls through to the HTTP path.
 *
 * This is deliberately conservative: the harness path must never be the
 * reason a message fails. Today only Hermes declares turn execution, and its
 * adapter streams from the same endpoint the HTTP path uses, so the switch is
 * behaviour-preserving.
 */
async function trySendViaHarness(
  message: string,
  cb: ChatCallbacks,
  _profile: string | undefined,
  resumeSessionId: string | undefined,
  history: Array<{ role: string; content: string }> | undefined,
): Promise<ChatHandle | null> {
  try {
    const registry = getHarnessRegistry();
    // Do NOT invent a session id. The transport generates `desk-<ms>-<uuid>`
    // and OpenClaw surfaces it as `body.user`; substituting our own would
    // change the wire contract. Pass the caller's id through untouched.
    const sessionId = resumeSessionId ?? "";
    const providerId = await registry.resolve(sessionId);

    if (!canRouteThroughHarness(registry.adapters, providerId)) {
      return null;
    }

    // Run the turn without blocking the caller's await: sendMessage must
    // return a ChatHandle immediately so the renderer can stop it.
    const stop = new AbortController();

    void (async () => {
      try {
        harnessTurnActive = true;
        await runTurnThroughHarness(
          registry.router,
          {
            onChunk: cb.onChunk,
            onReasoningChunk: cb.onReasoningChunk,
            onDone: (sid) => cb.onDone(sid),
            onError: (err) => cb.onError(err),
            onToolProgress: cb.onToolProgress,
            onUsage: cb.onUsage
              ? (u) =>
                  cb.onUsage?.({
                    promptTokens: u.promptTokens,
                    completionTokens: u.completionTokens,
                    totalTokens: u.totalTokens,
                  })
              : undefined,
          },
          {
            sessionId,
            input: {
              sessionId,
              message,
              history,
            },
          },
        );
      } catch (err) {
        // An adapter that cannot serve this turn must not swallow the
        // message. Hand it to the HTTP path's error contract instead of
        // throwing into the void.
        cb.onError(err instanceof Error ? err.message : String(err));
      } finally {
        harnessTurnActive = false;
      }
    })();

    return {
      abort: () => stop.abort(),
    } as ChatHandle;
  } catch {
    // No registry, resolver failure, or config read error — not our turn.
    return null;
  }
}

// Lazy init — called on first sendMessage or gateway start
let _initialized = false;
let _healthCheckInterval: ReturnType<typeof setInterval> | null = null;
function ensureInitialized(): void {
  if (_initialized) return;
  _initialized = true;
  if (!isRemoteMode()) {
    ensureApiServerConfig();
  }
  startHealthPolling();
}

function startHealthPolling(): void {
  if (_healthCheckInterval) return;
  _healthCheckInterval = setInterval(async () => {
    // Swallow here, not at the call site: a rejected promise from an async
    // timer is an UNHANDLED rejection, and Node >=15 turns that into process
    // exit. One unreachable gateway must not kill the kernel — that is the
    // crash loop that made every panel look dead. Measured 2026-11-03.
    try {
      apiServerAvailable = await isApiServerReady();
    } catch {
      apiServerAvailable = false;
      return;
    }
    // Stop polling once API is confirmed available — only re-check on demand
    if (apiServerAvailable && _healthCheckInterval) {
      clearInterval(_healthCheckInterval);
      _healthCheckInterval = null;
    }
  }, 15000);
}

export function stopHealthPolling(): void {
  if (_healthCheckInterval) {
    clearInterval(_healthCheckInterval);
    _healthCheckInterval = null;
  }
}

// ────────────────────────────────────────────────────
//  Gateway management
// ────────────────────────────────────────────────────

let gatewayProcess: ChildProcess | null = null;
let gatewayStartedByApp = false;

export function startGateway(profile?: string): boolean {
  // Defensive: the local gateway is never the right thing to spawn in
  // remote/SSH mode — the user is pointing at an off-machine server.
  // Callers should already gate, but several IPC handlers historically
  // forgot to (issue #266), and reaching `spawn(HERMES_PYTHON, …)` when
  // there's no local hermes-agent install produces an uncaught ENOENT
  // that pops a generic error dialog.  Refuse cleanly here.
  if (isRemoteMode()) {
    console.warn(
      "[gateway] startGateway() called in remote/SSH mode — refusing local spawn",
    );
    return false;
  }
  ensureInitialized();
  if (isGatewayRunning()) return false;

  // Pre-flight: verify the Python interpreter exists before attempting to
  // spawn. Without this check, spawn() fails with ENOENT and the error is
  // completely silent (stdio:"ignore", no error handler).
  if (!existsSync(HERMES_PYTHON)) {
    console.error(
      `[gateway] Cannot start: Python interpreter not found at ${HERMES_PYTHON}. ` +
        "Is hermes-agent installed?",
    );
    return false;
  }
  if (!existsSync(HERMES_REPO)) {
    console.error(
      `[gateway] Cannot start: hermes-agent repo not found at ${HERMES_REPO}. ` +
        "Is hermes-agent installed?",
    );
    return false;
  }

  // Build gateway env with profile API keys
  const gatewayEnv: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PATH: getEnhancedPath(),
    HOME: homedir(),
    HERMES_HOME: HERMES_HOME,
    API_SERVER_ENABLED: "true", // Ensure API server starts with gateway
  };

  // Inject ALL profile API keys so the gateway can authenticate with any provider.
  const profileEnv = readEnv(profile);
  for (const [key, value] of Object.entries(profileEnv)) {
    if (value) {
      gatewayEnv[key] = value;
    }
  }

  // Route stderr to a log file so startup errors are visible for debugging.
  // stdout is still ignored (the gateway daemonizes and writes its own logs).
  const logDir = HERMES_HOME;
  try {
    mkdirSync(logDir, { recursive: true });
  } catch {
    // ignore
  }
  const logPath = join(logDir, "gateway-stderr.log");
  const stderrStream = createWriteStream(logPath, { flags: "a" });

  gatewayProcess = spawn(HERMES_PYTHON, hermesCliArgs(["gateway"]), {
    cwd: HERMES_REPO,
    env: gatewayEnv,
    stdio: ["ignore", "ignore", stderrStream],
    detached: true,
    ...HIDDEN_SUBPROCESS_OPTIONS,
  });

  gatewayProcess.on("error", (err) => {
    console.error("[gateway] Failed to spawn gateway process:", err.message);
    gatewayProcess = null;
    gatewayStartedByApp = false;
    apiServerAvailable = false;
  });

  gatewayProcess.on("close", (code, signal) => {
    if (code !== null && code !== 0) {
      console.error(
        `[gateway] Process exited with code ${code}${signal ? ` (signal: ${signal})` : ""}. ` +
          `Check ${logPath} for details.`,
      );
    }
    gatewayProcess = null;
    gatewayStartedByApp = false;
    apiServerAvailable = false;
    // Restart health polling to detect if gateway comes back
    startHealthPolling();
  });

  gatewayProcess.unref();
  gatewayStartedByApp = true;

  // Wait a bit then check if API server came up
  setTimeout(async () => {
    try {
      apiServerAvailable = await isApiServerReady();
    } catch {
      apiServerAvailable = false;
    }
  }, 3000);

  return true;
}

function parsePidFromFile(pidFile: string): number | null {
  if (!existsSync(pidFile)) return null;
  try {
    const raw = readFileSync(pidFile, "utf-8").trim();
    // PID file can be JSON ({"pid": 1234, ...}) or plain integer
    const parsed = raw.startsWith("{")
      ? JSON.parse(raw).pid
      : parseInt(raw, 10);
    return typeof parsed === "number" && !isNaN(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Returns candidate gateway.pid paths to check. The hermes CLI writes the
 * PID file into the active profile's home directory when a named profile is
 * in use (e.g. ~/.hermes/profiles/fatha/gateway.pid), falling back to
 * ~/.hermes/gateway.pid for the default profile. We check both so that
 * isGatewayRunning() works regardless of which profile is active.
 */
function gatewayPidPaths(): string[] {
  const paths: string[] = [join(HERMES_HOME, "gateway.pid")];
  const activeProfile = getActiveProfileNameSync();
  if (activeProfile && activeProfile !== "default") {
    paths.push(join(profileHome(activeProfile), "gateway.pid"));
  }
  return paths;
}

function readPidFile(): number | null {
  for (const pidFile of gatewayPidPaths()) {
    const pid = parsePidFromFile(pidFile);
    if (pid !== null) return pid;
  }
  return null;
}

export function stopGateway(force = false): void {
  if (!force && !gatewayStartedByApp) return;

  if (gatewayProcess && !gatewayProcess.killed) {
    gatewayProcess.kill("SIGTERM");
    gatewayProcess = null;
  }
  const pid = readPidFile();
  if (pid) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already dead
    }
  }
  // Always clear the PID file once we've signalled it. Leaving a stale PID
  // around means the next isGatewayRunning() / stopGateway() call can hit
  // an unrelated process that the OS has since assigned the same PID.
  for (const pidFile of gatewayPidPaths()) {
    if (existsSync(pidFile)) {
      try {
        unlinkSync(pidFile);
      } catch {
        // best-effort; will be overwritten on next gateway start
      }
    }
  }
  gatewayStartedByApp = false;
  apiServerAvailable = false;
}

// Python image prefixes covering both native Windows (pythonw.exe / python.exe)
// and POSIX (python, python3, pythonw). Used to verify the PID we read from
// gateway.pid actually belongs to a python process before reporting alive.
const GATEWAY_IMAGE_PREFIXES = ["python", "pythonw"];

export function isGatewayRunning(): boolean {
  if (gatewayProcess && !gatewayProcess.killed) return true;
  const pid = readPidFile();
  if (!pid) return false;
  return pidIsAliveAs(pid, GATEWAY_IMAGE_PREFIXES);
}

export function isApiReady(): boolean {
  return apiServerAvailable === true;
}

export function testRemoteConnection(
  url: string,
  apiKey?: string,
): Promise<boolean> {
  return diagnoseRemoteConnection(url, undefined, apiKey).then(
    (diagnostic) => diagnostic.ok,
  );
}

export function restartGateway(profile?: string): void {
  // Same defensive gate as startGateway — the local gateway has no role
  // in remote/SSH mode.  Cheap to check; catches IPC paths that don't
  // wrap their restart calls in an isRemoteMode() check.
  if (isRemoteMode()) return;
  if (!gatewayStartedByApp && !isGatewayRunning()) return;
  stopGateway(true);
  setTimeout(() => {
    startGateway(profile);
  }, 500);
}

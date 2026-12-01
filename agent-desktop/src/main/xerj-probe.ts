// XERJ probe — optional Tier-2 managed tool surface.
//
// Scope: stateless HTTP probe against a configured XERJ endpoint:
//   GET /                        → reachability + banner/version (optional)
//   GET /_cluster/health         → cluster status (optional; may require auth)
//   GET /_cat/indices?format=json → index count (optional; may require auth)
//
// Never throws. Callers always get a stable result shape.

const XERJ_PROBE_TIMEOUT_MS_CONST = 6_000;

export const XERJ_PROBE_TIMEOUT_MS = XERJ_PROBE_TIMEOUT_MS_CONST;
export const XERJ_DEFAULT_URL = "http://127.0.0.1:9200";

export interface XerjProbeOptions {
  /** Full Authorization header value, e.g. `ApiKey <key>`. */
  authHeader?: string | null;
}

export interface XerjProbeResult {
  reachable: boolean;
  baseUrl: string;
  version: string | null;
  clusterStatus: string | null;
  indexCount: number | null;
  authNote: string | null;
  error: string | null;
  scannedAt: string;
}

export function normalizeXerjBaseUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

function withTimeoutRace<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout after ${timeoutMs}ms`)),
      timeoutMs,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function fetchBounded(
  url: string,
  timeoutMs: number,
  headers: Record<string, string>,
): Promise<{
  ok: boolean;
  status: number | null;
  body: unknown;
  error: string | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response: Response = await withTimeoutRace(
      fetch(url, {
        method: "GET",
        signal: controller.signal,
        headers,
      }),
      timeoutMs,
    );
    const contentType = response.headers.get("content-type") ?? "";
    const body =
      response.ok && contentType.includes("application/json")
        ? ((await withTimeoutRace(
            response.json().catch(() => null),
            timeoutMs,
          )) as unknown)
        : null;
    return { ok: response.ok, status: response.status, body, error: null };
  } catch (err) {
    return { ok: false, status: null, body: null, error: String(err) };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeXerj(
  rawBaseUrl: string | null | undefined,
  options: XerjProbeOptions = {},
): Promise<XerjProbeResult> {
  const baseUrl = normalizeXerjBaseUrl(rawBaseUrl) ?? XERJ_DEFAULT_URL;
  const scannedAt = new Date().toISOString();

  const headers: Record<string, string> = { accept: "application/json" };
  if (options.authHeader) headers.Authorization = options.authHeader;

  const root = await fetchBounded(baseUrl, XERJ_PROBE_TIMEOUT_MS, headers);
  if (root.status === null) {
    return {
      reachable: false,
      baseUrl,
      version: null,
      clusterStatus: null,
      indexCount: null,
      authNote: null,
      error: root.error ?? "XERJ endpoint unreachable",
      scannedAt,
    };
  }

  const version =
    root.body && typeof root.body === "object"
      ? ((root.body as { version?: { number?: string } }).version?.number ?? null)
      : null;

  const [cluster, indices] = await Promise.all([
    fetchBounded(`${baseUrl}/_cluster/health`, XERJ_PROBE_TIMEOUT_MS, headers),
    fetchBounded(`${baseUrl}/_cat/indices?format=json`, XERJ_PROBE_TIMEOUT_MS, headers),
  ]);

  const authFailure =
    cluster.status === 401 ||
    cluster.status === 403 ||
    indices.status === 401 ||
    indices.status === 403;
  const authNote = authFailure
    ? "Reachable but cluster/index inventory requires valid authorization."
    : null;

  const clusterStatus =
    cluster.ok && cluster.body && typeof cluster.body === "object"
      ? ((cluster.body as { status?: string }).status ?? null)
      : null;

  const indexCount =
    indices.ok && Array.isArray(indices.body) ? indices.body.length : null;

  return {
    reachable: true,
    baseUrl,
    version,
    clusterStatus,
    indexCount,
    authNote,
    error: null,
    scannedAt,
  };
}

import { useEffect, useState } from "react";
import {
  Check,
  CheckCircle,
  Download,
  ExternalLink,
  Refresh,
  XCircle,
} from "../../assets/icons";

type XerjProbeResult = Awaited<
  ReturnType<Window["hermesAPI"]["xerjProbeConfigured"]>
>;
type BusyAction = "save" | "clear" | "test" | "install" | null;

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      parsed.username !== "" ||
      parsed.password !== ""
    ) {
      return null;
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function Xerj(props: {
  onOpenMcp?: () => void;
}): React.JSX.Element {
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [baseUrl, setBaseUrl] = useState("");
  const [authConfigured, setAuthConfigured] = useState(false);
  const [authHeader, setAuthHeader] = useState("");
  const [probeResult, setProbeResult] = useState<XerjProbeResult | null>(null);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [mcpMessage, setMcpMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const config = await window.hermesAPI.xerjConfigRead();
        if (!active) return;
        setBaseUrl(config.baseUrl);
        setAuthConfigured(config.authConfigured);
      } catch (err) {
        if (!active) return;
        setError(
          `Unable to load XERJ connection settings: ${errorDetail(err)}`,
        );
      } finally {
        if (active) setLoadingConfig(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const getOrigin = (): string | null => {
    const origin = normalizeOrigin(baseUrl);
    if (!origin) {
      setFieldError(
        "Base URL must be an http(s) origin without credentials, path, query, or fragment.",
      );
      setError(
        "Base URL must be an http(s) origin without credentials, path, query, or fragment.",
      );
      setActionMessage(null);
      return null;
    }
    setFieldError(null);
    setError(null);
    return origin;
  };

  const saveConnection = async (): Promise<void> => {
    const origin = getOrigin();
    if (!origin) return;

    const replacement = authHeader.trim();
    const patch: { baseUrl: string; authHeader?: string } = {
      baseUrl: origin,
    };
    if (replacement) patch.authHeader = replacement;

    setBusy("save");
    setActionMessage(null);
    setError(null);
    try {
      const result = await window.hermesAPI.xerjConfigSave(patch);
      if (!result.ok) {
        setError(result.error ?? "Unable to save XERJ connection settings.");
        return;
      }
      if (result.config) {
        setBaseUrl(result.config.baseUrl);
        setAuthConfigured(result.config.authConfigured);
      }
      setAuthHeader("");
      setActionMessage("Connection settings saved.");
    } catch (err) {
      setError(`Unable to save XERJ connection settings: ${errorDetail(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const clearSavedAuth = async (): Promise<void> => {
    setBusy("clear");
    setActionMessage(null);
    setError(null);
    try {
      const result = await window.hermesAPI.xerjConfigSave({
        clearAuth: true,
      });
      if (!result.ok) {
        setError(result.error ?? "Unable to clear the saved authorization.");
        return;
      }
      setAuthHeader("");
      setAuthConfigured(result.config?.authConfigured ?? false);
      setActionMessage("Saved authorization cleared.");
    } catch (err) {
      setError(`Unable to clear the saved authorization: ${errorDetail(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const testConnection = async (): Promise<void> => {
    const origin = getOrigin();
    if (!origin) return;

    const replacement = authHeader.trim();
    setBusy("test");
    setError(null);
    setActionMessage(null);
    try {
      const result = replacement
        ? await window.hermesAPI.xerjProbeConfigured(origin, {
            authHeader: replacement,
          })
        : await window.hermesAPI.xerjProbeConfigured(origin);
      setProbeResult(result);
    } catch (err) {
      setError(`Unable to test the XERJ connection: ${errorDetail(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const installMcp = async (): Promise<void> => {
    setBusy("install");
    setMcpMessage(null);
    setError(null);
    try {
      const result = await window.hermesAPI.registerXerjMcp();
      if (!result.ok) {
        setError(result.error ?? "Unable to install or re-register XERJ MCP.");
        return;
      }
      setMcpMessage("XERJ MCP installed or re-registered.");
    } catch (err) {
      setError(`Unable to install or re-register XERJ MCP: ${errorDetail(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const connectionLabel =
    busy === "test"
      ? "Testing"
      : probeResult
        ? probeResult.reachable
          ? "Reachable"
          : "Unreachable"
        : "Not tested";

  return (
    <div className="mcp-container" data-testid="xerj-pane">
      <header className="mcp-header">
        <div className="mcp-header-text">
          <h1 className="mcp-title">Xerj</h1>
          <p className="mcp-subtitle">
            Configure and verify the managed search service.
          </p>
          <p className="mcp-subtitle">
            Last scan: {probeResult?.scannedAt ?? "Never"}
          </p>
        </div>
        <span className="mcp-badge" role="status">
          Connection: {connectionLabel}
        </span>
      </header>

      {error && (
        <div className="mcp-error" role="alert">
          {error}
        </div>
      )}

      {loadingConfig ? (
        <div className="mcp-empty" role="status">
          Loading connection settings…
        </div>
      ) : (
        <>
          <section className="mcp-add" aria-labelledby="xerj-connection-title">
            <h2 className="mcp-add-title" id="xerj-connection-title">
              Connection
            </h2>
            <div className="mcp-add-grid">
              <div className="mcp-add-field">
                <label className="mcp-add-label" htmlFor="xerj-base-url">
                  Base URL
                </label>
                <input
                  id="xerj-base-url"
                  className="input"
                  type="url"
                  autoComplete="off"
                  value={baseUrl}
                  aria-invalid={fieldError ? "true" : "false"}
                  aria-describedby={
                    fieldError ? "xerj-base-url-error" : undefined
                  }
                  placeholder="http://127.0.0.1:9200"
                  onChange={(event) => {
                    setBaseUrl(event.target.value);
                    setFieldError(null);
                    setError(null);
                    setActionMessage(null);
                  }}
                  disabled={busy !== null}
                />
                {fieldError && (
                  <span
                    className="mcp-add-error"
                    id="xerj-base-url-error"
                  >
                    {fieldError}
                  </span>
                )}
              </div>

              <div className="mcp-add-field">
                <label
                  className="mcp-add-label"
                  htmlFor="xerj-authorization"
                >
                  Authorization header
                </label>
                <input
                  id="xerj-authorization"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={authHeader}
                  placeholder="Enter a replacement value"
                  onChange={(event) => {
                    setAuthHeader(event.target.value);
                    setActionMessage(null);
                    setError(null);
                  }}
                  disabled={busy !== null}
                />
                <span className="mcp-add-hint">
                  {authConfigured
                    ? "A saved value is configured. Leave this empty to preserve it."
                    : "No saved authorization."}
                </span>
              </div>
            </div>

            <div className="mcp-add-actions">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void clearSavedAuth()}
                disabled={!authConfigured || busy !== null}
              >
                Clear saved authorization
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void saveConnection()}
                disabled={busy !== null}
              >
                <Check size={14} aria-hidden="true" />
                {busy === "save" ? "Saving…" : "Save connection"}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void testConnection()}
                disabled={busy !== null}
              >
                <Refresh size={14} aria-hidden="true" />
                {busy === "test" ? "Testing…" : "Test connection"}
              </button>
            </div>
            {actionMessage && (
              <p className="mcp-add-hint" role="status">
                {actionMessage}
              </p>
            )}
          </section>

          <section className="mcp-add" aria-labelledby="xerj-test-title">
            <h2 className="mcp-add-title" id="xerj-test-title">
              Connection test
            </h2>
            {!probeResult ? (
              <div className="mcp-empty">
                No connection test has run yet.
              </div>
            ) : (
              <>
                <p
                  className={`mcp-probe-result ${probeResult.reachable ? "ok" : "fail"}`}
                >
                  {probeResult.reachable ? (
                    <CheckCircle size={14} aria-hidden="true" />
                  ) : (
                    <XCircle size={14} aria-hidden="true" />
                  )}
                  {probeResult.reachable ? "Reachable" : "Unreachable"}
                </p>
                {probeResult.error && (
                  <div className="mcp-error">{probeResult.error}</div>
                )}
                <dl className="mcp-list">
                  <div className="mcp-row">
                    <dt className="mcp-row-label">Version</dt>
                    <dd className="mcp-row-detail">
                      {probeResult.version ?? "Unavailable"}
                    </dd>
                  </div>
                  <div className="mcp-row">
                    <dt className="mcp-row-label">Cluster status</dt>
                    <dd className="mcp-row-detail">
                      {probeResult.clusterStatus ?? "Unavailable"}
                    </dd>
                  </div>
                  <div className="mcp-row">
                    <dt className="mcp-row-label">Index count</dt>
                    <dd className="mcp-row-detail">
                      {probeResult.indexCount ?? "Unavailable"}
                    </dd>
                  </div>
                  <div className="mcp-row">
                    <dt className="mcp-row-label">Authorization</dt>
                    <dd className="mcp-row-detail">
                      {probeResult.authNote ??
                        "No authorization limitation reported."}
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </section>

          <section className="mcp-add" aria-labelledby="xerj-mcp-title">
            <h2 className="mcp-add-title" id="xerj-mcp-title">
              MCP registration
            </h2>
            <p className="mcp-subtitle">
              Install or refresh the local XERJ MCP entry using the saved
              connection settings.
            </p>
            <div className="mcp-add-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void installMcp()}
                disabled={busy !== null}
              >
                <Download size={14} aria-hidden="true" />
                {busy === "install"
                  ? "Installing…"
                  : "Install / re-register MCP"}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={props.onOpenMcp}
                disabled={!props.onOpenMcp || busy !== null}
              >
                <ExternalLink size={14} aria-hidden="true" />
                Open MCP screen
              </button>
            </div>
            {mcpMessage && (
              <p className="mcp-add-hint" role="status">
                {mcpMessage}
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}

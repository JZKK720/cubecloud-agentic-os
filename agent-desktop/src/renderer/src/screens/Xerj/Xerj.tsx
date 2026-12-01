import { useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";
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
  const { t } = useI18n();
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
          t("runtime.xerjPane.loadError", { detail: errorDetail(err) }),
        );
      } finally {
        if (active) setLoadingConfig(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [t]);

  const getOrigin = (): string | null => {
    const origin = normalizeOrigin(baseUrl);
    if (!origin) {
      const message = t("runtime.xerjPane.invalidBaseUrl");
      setFieldError(message);
      setError(message);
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
        setError(result.error ?? t("runtime.xerjPane.saveErrorFallback"));
        return;
      }
      if (result.config) {
        setBaseUrl(result.config.baseUrl);
        setAuthConfigured(result.config.authConfigured);
      }
      setAuthHeader("");
      setActionMessage(t("runtime.xerjPane.saveSuccess"));
    } catch (err) {
      setError(
        t("runtime.xerjPane.saveError", { detail: errorDetail(err) }),
      );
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
        setError(result.error ?? t("runtime.xerjPane.clearErrorFallback"));
        return;
      }
      setAuthHeader("");
      setAuthConfigured(result.config?.authConfigured ?? false);
      setActionMessage(t("runtime.xerjPane.clearSuccess"));
    } catch (err) {
      setError(
        t("runtime.xerjPane.clearError", { detail: errorDetail(err) }),
      );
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
      setError(t("runtime.xerjPane.testError", { detail: errorDetail(err) }));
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
        setError(result.error ?? t("runtime.xerjPane.installErrorFallback"));
        return;
      }
      setMcpMessage(t("runtime.xerjPane.installSuccess"));
    } catch (err) {
      setError(
        t("runtime.xerjPane.installError", { detail: errorDetail(err) }),
      );
    } finally {
      setBusy(null);
    }
  };

  const connectionLabel =
    busy === "test"
      ? t("runtime.xerjPane.testingStatus")
      : probeResult
        ? probeResult.reachable
          ? t("runtime.xerjPane.reachable")
          : t("runtime.xerjPane.unreachable")
        : t("runtime.xerjPane.notTested");

  return (
    <div className="mcp-container" data-testid="xerj-pane">
      <header className="mcp-header">
        <div className="mcp-header-text">
          <h1 className="mcp-title">{t("runtime.xerjPane.title")}</h1>
          <p className="mcp-subtitle">{t("runtime.xerjPane.summary")}</p>
          <p className="mcp-subtitle">
            {t("runtime.xerjPane.lastScan", {
              value:
                probeResult?.scannedAt ?? t("runtime.xerjPane.never"),
            })}
          </p>
        </div>
        <span className="mcp-badge" role="status">
          {t("runtime.xerjPane.connectionBadge", { status: connectionLabel })}
        </span>
      </header>

      {error && (
        <div className="mcp-error" role="alert">
          {error}
        </div>
      )}

      {loadingConfig ? (
        <div className="mcp-empty" role="status">
          {t("runtime.xerjPane.loading")}
        </div>
      ) : (
        <>
          <section className="mcp-add" aria-labelledby="xerj-connection-title">
            <h2 className="mcp-add-title" id="xerj-connection-title">
              {t("runtime.xerjPane.connection")}
            </h2>
            <div className="mcp-add-grid">
              <div className="mcp-add-field">
                <label className="mcp-add-label" htmlFor="xerj-base-url">
                  {t("runtime.xerjPane.baseUrl")}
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
                  placeholder={t("runtime.xerjPane.baseUrlPlaceholder")}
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
                  {t("runtime.xerjPane.authorizationHeader")}
                </label>
                <input
                  id="xerj-authorization"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={authHeader}
                  placeholder={t(
                    "runtime.xerjPane.authorizationPlaceholder",
                  )}
                  onChange={(event) => {
                    setAuthHeader(event.target.value);
                    setActionMessage(null);
                    setError(null);
                  }}
                  disabled={busy !== null}
                />
                <span className="mcp-add-hint">
                  {authConfigured
                    ? t("runtime.xerjPane.authConfigured")
                    : t("runtime.xerjPane.authMissing")}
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
                {t("runtime.xerjPane.clearAuthorization")}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void saveConnection()}
                disabled={busy !== null}
              >
                <Check size={14} aria-hidden="true" />
                {busy === "save"
                  ? t("runtime.xerjPane.saving")
                  : t("runtime.xerjPane.saveConnection")}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void testConnection()}
                disabled={busy !== null}
              >
                <Refresh size={14} aria-hidden="true" />
                {busy === "test"
                  ? t("runtime.xerjPane.testing")
                  : t("runtime.xerjPane.testConnection")}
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
              {t("runtime.xerjPane.connectionTest")}
            </h2>
            {!probeResult ? (
              <div className="mcp-empty">
                {t("runtime.xerjPane.noTest")}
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
                  {probeResult.reachable
                    ? t("runtime.xerjPane.reachable")
                    : t("runtime.xerjPane.unreachable")}
                </p>
                {probeResult.error && (
                  <div className="mcp-error">{probeResult.error}</div>
                )}
                <dl className="mcp-list">
                  <div className="mcp-row">
                    <dt className="mcp-row-label">
                      {t("runtime.xerjPane.version")}
                    </dt>
                    <dd className="mcp-row-detail">
                      {probeResult.version ??
                        t("runtime.xerjPane.unavailableValue")}
                    </dd>
                  </div>
                  <div className="mcp-row">
                    <dt className="mcp-row-label">
                      {t("runtime.xerjPane.clusterStatus")}
                    </dt>
                    <dd className="mcp-row-detail">
                      {probeResult.clusterStatus ??
                        t("runtime.xerjPane.unavailableValue")}
                    </dd>
                  </div>
                  <div className="mcp-row">
                    <dt className="mcp-row-label">
                      {t("runtime.xerjPane.indexCount")}
                    </dt>
                    <dd className="mcp-row-detail">
                      {probeResult.indexCount ??
                        t("runtime.xerjPane.unavailableValue")}
                    </dd>
                  </div>
                  <div className="mcp-row">
                    <dt className="mcp-row-label">
                      {t("runtime.xerjPane.authorization")}
                    </dt>
                    <dd className="mcp-row-detail">
                      {probeResult.authNote ??
                        t("runtime.xerjPane.noAuthorizationLimit")}
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </section>

          <section className="mcp-add" aria-labelledby="xerj-mcp-title">
            <h2 className="mcp-add-title" id="xerj-mcp-title">
              {t("runtime.xerjPane.mcpRegistration")}
            </h2>
            <p className="mcp-subtitle">
              {t("runtime.xerjPane.mcpDescription")}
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
                  ? t("runtime.xerjPane.installing")
                  : t("runtime.xerjPane.installMcp")}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={props.onOpenMcp}
                disabled={!props.onOpenMcp || busy !== null}
              >
                <ExternalLink size={14} aria-hidden="true" />
                {t("runtime.xerjPane.openMcp")}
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

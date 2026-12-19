import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";
import {
  Check,
  CheckCircle,
  ExternalLink,
  Refresh,
  XCircle,
} from "../../assets/icons";

type OpenVikingProbe = Awaited<
  ReturnType<Window["hermesAPI"]["openvikingConfigProbe"]>
>;
type OpenVikingConfig = Awaited<
  ReturnType<Window["hermesAPI"]["openvikingConfigRead"]>
>;
type McpStatus = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceOpenvikingMcpStatus"]>
>;
type BusyAction = "save" | "test" | "clear" | null;

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isValidOriginUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^https?:\/\/[^\s/]+\/?$/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.origin === trimmed.replace(/\/$/, "");
  } catch {
    return false;
  }
}

export default function OpenViking(props: {
  onOpenIntegrations?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [probe, setProbe] = useState<OpenVikingProbe | null>(null);
  const [mcp, setMcp] = useState<McpStatus | null>(null);
  const [mcpFailed, setMcpFailed] = useState(false);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<{
    key: string;
    detail: string;
  } | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const applyConfig = useCallback((config: OpenVikingConfig): void => {
    setBaseUrl(config.baseUrl);
    setApiKeyConfigured(config.apiKeyConfigured);
  }, []);

  const runProbe = useCallback(async (): Promise<void> => {
    const result = await window.hermesAPI.openvikingConfigProbe();
    setProbe(result);
  }, []);

  const loadMcp = useCallback(async (): Promise<void> => {
    try {
      const status = await window.hermesAPI.workspaceOpenvikingMcpStatus();
      setMcp(status);
      setMcpFailed(false);
    } catch {
      setMcp(null);
      setMcpFailed(true);
    }
  }, []);

  const loadAll = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    setLoadError(null);
    try {
      const config = await window.hermesAPI.openvikingConfigRead();
      applyConfig(config);
    } catch (err) {
      setLoadError({
        key: "runtime.openvikingPane.loadError",
        detail: errorDetail(err),
      });
    }
    try {
      await runProbe();
    } catch (err) {
      setLoadError({
        key: "runtime.openvikingPane.testError",
        detail: errorDetail(err),
      });
    }
    await loadMcp();
    setLoading(false);
  }, [applyConfig, loadMcp, runProbe]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const requireValidOrigin = (): string | null => {
    if (!isValidOriginUrl(baseUrl)) {
      setFieldError(t("tools.panels.openviking.configInvalidUrl"));
      setError(null);
      setActionMessage(null);
      return null;
    }
    setFieldError(null);
    setError(null);
    return baseUrl.trim().replace(/\/$/, "");
  };

  const saveConnection = async (): Promise<void> => {
    const origin = requireValidOrigin();
    if (!origin) return;

    const patch: { baseUrl: string; apiKey?: string } = { baseUrl: origin };
    if (apiKey.trim()) patch.apiKey = apiKey.trim();

    setBusy("save");
    setActionMessage(null);
    setError(null);
    try {
      const result = await window.hermesAPI.openvikingConfigSave(patch);
      if (!result.ok) {
        setError(result.error ?? t("tools.panels.openviking.configSaveError"));
        return;
      }
      if (result.config) applyConfig(result.config);
      setApiKey("");
      setActionMessage(t("tools.panels.openviking.configSaved"));
      await runProbe();
    } catch (err) {
      setError(
        t("tools.panels.openviking.configSaveError") +
          ` (${errorDetail(err)})`,
      );
    } finally {
      setBusy(null);
    }
  };

  const testConnection = async (): Promise<void> => {
    const origin = requireValidOrigin();
    if (!origin) return;

    setBusy("test");
    setError(null);
    setActionMessage(null);
    try {
      const key = apiKey.trim();
      const result = key
        ? await window.hermesAPI.openvikingConfigProbe(origin, { apiKey: key })
        : await window.hermesAPI.openvikingConfigProbe(origin);
      setProbe(result);
    } catch (err) {
      setError(
        t("runtime.openvikingPane.testError", { detail: errorDetail(err) }),
      );
    } finally {
      setBusy(null);
    }
  };

  const clearKey = async (): Promise<void> => {
    setBusy("clear");
    setActionMessage(null);
    setError(null);
    try {
      const result = await window.hermesAPI.openvikingConfigSave({
        clearApiKey: true,
      });
      if (!result.ok) {
        setError(result.error ?? t("tools.panels.openviking.configSaveError"));
        return;
      }
      if (result.config) applyConfig(result.config);
      setApiKey("");
      setActionMessage(t("tools.panels.openviking.configCleared"));
      await runProbe();
    } catch (err) {
      setError(
        t("tools.panels.openviking.configSaveError") +
          ` (${errorDetail(err)})`,
      );
    } finally {
      setBusy(null);
    }
  };

  const connectionLabel =
    busy === "test"
      ? t("runtime.openvikingPane.testingStatus")
      : probe
        ? probe.reachable
          ? t("tools.panels.openviking.reachable")
          : t("tools.panels.openviking.unreachable")
        : t("runtime.openvikingPane.notTested");

  const unavailable = t("runtime.openvikingPane.unavailableValue");
  const errorText =
    error ??
    (loadError
      ? t(loadError.key, { detail: loadError.detail })
      : null);

  return (
    <div className="mcp-container" data-testid="openviking-pane">
      <header className="mcp-header">
        <div className="mcp-header-text">
          <h1 className="mcp-title">{t("runtime.openvikingPane.title")}</h1>
          <p className="mcp-subtitle">
            {t("tools.panels.openviking.subtitle")}
          </p>
          <p className="mcp-subtitle">
            {t("runtime.openvikingPane.externalNote")}
          </p>
          <p className="mcp-subtitle">
            {t("runtime.openvikingPane.lastScan", {
              value: probe?.scannedAt ?? t("runtime.openvikingPane.never"),
            })}
          </p>
        </div>
        <div className="mcp-header-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void loadAll()}
            disabled={loading || busy !== null}
          >
            <Refresh size={14} aria-hidden="true" />
            {t("common.refresh")}
          </button>
        </div>
        <span className="mcp-badge" role="status">
          {t("runtime.openvikingPane.connectionBadge", {
            status: connectionLabel,
          })}
        </span>
      </header>

      {errorText && (
        <div className="mcp-error" role="alert">
          {errorText}
        </div>
      )}

      {loading ? (
        <div className="mcp-empty" role="status">
          {t("runtime.openvikingPane.loading")}
        </div>
      ) : (
        <>
          <section
            className="mcp-add"
            aria-labelledby="openviking-config-title"
          >
            <h2 className="mcp-add-title" id="openviking-config-title">
              {t("tools.panels.openviking.configTitle")}
            </h2>
            <div className="mcp-add-grid">
              <div className="mcp-add-field">
                <label className="mcp-add-label" htmlFor="openviking-base-url">
                  {t("tools.panels.openviking.configUrl")}
                </label>
                <input
                  id="openviking-base-url"
                  className="input"
                  type="url"
                  autoComplete="off"
                  value={baseUrl}
                  aria-invalid={fieldError ? "true" : "false"}
                  aria-describedby={
                    fieldError ? "openviking-base-url-error" : undefined
                  }
                  placeholder="http://127.0.0.1:1933"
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
                    id="openviking-base-url-error"
                  >
                    {fieldError}
                  </span>
                )}
              </div>

              <div className="mcp-add-field">
                <label className="mcp-add-label" htmlFor="openviking-api-key">
                  {t("tools.panels.openviking.configKey")}
                </label>
                <input
                  id="openviking-api-key"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={apiKey}
                  placeholder={
                    apiKeyConfigured
                      ? t("tools.panels.openviking.configKeySet")
                      : ""
                  }
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setActionMessage(null);
                    setError(null);
                  }}
                  disabled={busy !== null}
                />
                <span className="mcp-add-hint">
                  {t("tools.panels.openviking.configKeyHint")}
                </span>
              </div>
            </div>

            <div className="mcp-add-actions">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void clearKey()}
                disabled={!apiKeyConfigured || busy !== null}
              >
                {t("tools.panels.openviking.configClearKey")}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void saveConnection()}
                disabled={busy !== null}
              >
                <Check size={14} aria-hidden="true" />
                {busy === "save"
                  ? t("common.saving")
                  : t("tools.panels.openviking.configSave")}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void testConnection()}
                disabled={busy !== null}
              >
                <Refresh size={14} aria-hidden="true" />
                {busy === "test"
                  ? t("runtime.openvikingPane.testing")
                  : t("tools.panels.openviking.configProbe")}
              </button>
            </div>
            {actionMessage && (
              <p className="mcp-add-hint" role="status">
                {actionMessage}
              </p>
            )}
          </section>

          <section className="mcp-add" aria-labelledby="openviking-status-title">
            <h2 className="mcp-add-title" id="openviking-status-title">
              {t("runtime.openvikingPane.status")}
            </h2>
            {!probe ? (
              <div className="mcp-empty">
                {t("runtime.openvikingPane.noProbe")}
              </div>
            ) : (
              <>
                <p
                  className={`mcp-probe-result ${probe.reachable ? "ok" : "fail"}`}
                >
                  {probe.reachable ? (
                    <CheckCircle size={14} aria-hidden="true" />
                  ) : (
                    <XCircle size={14} aria-hidden="true" />
                  )}
                  {probe.reachable
                    ? t("tools.panels.openviking.reachable")
                    : t("tools.panels.openviking.unreachable")}
                </p>
                {probe.error && <div className="mcp-error">{probe.error}</div>}
                <dl className="mcp-list">
                  <div className="mcp-row">
                    <dt className="mcp-row-label">
                      {t("runtime.openvikingPane.endpoint")}
                    </dt>
                    <dd className="mcp-row-detail">
                      {probe.baseUrl || unavailable}
                    </dd>
                  </div>
                  <div className="mcp-row">
                    <dt className="mcp-row-label">
                      {t("runtime.openvikingPane.sessionCount")}
                    </dt>
                    <dd className="mcp-row-detail">
                      {probe.sessionCount !== null
                        ? String(probe.sessionCount)
                        : unavailable}
                    </dd>
                  </div>
                  <div className="mcp-row">
                    <dt className="mcp-row-label">
                      {t("runtime.openvikingPane.authNote")}
                    </dt>
                    <dd className="mcp-row-detail">
                      {probe.authNote ?? t("runtime.openvikingPane.noAuthNote")}
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </section>

          <section className="mcp-add" aria-labelledby="openviking-mcp-title">
            <h2 className="mcp-add-title" id="openviking-mcp-title">
              {t("runtime.openvikingPane.mcpBroker")}
            </h2>
            <p className="mcp-subtitle">
              {t("workspaceConsole.openvikingMcpHint")}
            </p>
            {mcpFailed ? (
              <div className="mcp-error" role="alert">
                {t("workspaceConsole.openvikingMcpStatusFailed")}
              </div>
            ) : !mcp ? (
              <div className="mcp-empty">
                {t("workspaceConsole.openvikingMcpChecking")}
              </div>
            ) : (
              <>
                <p
                  className={`mcp-probe-result ${mcp.available ? "ok" : "fail"}`}
                >
                  {mcp.available ? (
                    <CheckCircle size={14} aria-hidden="true" />
                  ) : (
                    <XCircle size={14} aria-hidden="true" />
                  )}
                  {mcp.available
                    ? t("workspaceConsole.openvikingMcpReady")
                    : t("workspaceConsole.openvikingMcpUnavailable")}
                </p>
                <dl className="mcp-list">
                  <div className="mcp-row">
                    <dt className="mcp-row-label">
                      {t("runtime.openvikingPane.endpoint")}
                    </dt>
                    <dd className="mcp-row-detail">{mcp.url ?? unavailable}</dd>
                  </div>
                  <div className="mcp-row">
                    <dt className="mcp-row-label">
                      {t("workspaceConsole.openvikingMcpToolsLabel")}
                    </dt>
                    <dd className="mcp-row-detail">
                      {mcp.toolNames.length > 0
                        ? mcp.toolNames.join(", ")
                        : unavailable}
                    </dd>
                  </div>
                </dl>
              </>
            )}
            <div className="mcp-add-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={props.onOpenIntegrations}
                disabled={!props.onOpenIntegrations}
              >
                <ExternalLink size={14} aria-hidden="true" />
                {t("runtime.openvikingPane.openIntegrations")}
              </button>
            </div>
            <p className="mcp-add-hint">
              {t("tools.panels.openviking.configBrokerHint")}
            </p>
          </section>
        </>
      )}
    </div>
  );
}

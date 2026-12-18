import { useEffect, useRef, useState } from "react";
import type { WorkspaceControlManifest } from "../../../../shared/workspace-control";
import {
  WORKSPACE_BUNDLE_PROMOTE_SCOPE,
  WORKSPACE_MCP_MANAGE_SCOPE,
} from "../../../../shared/workspace-scopes";
import { useI18n } from "../../components/useI18n";

const READ_ONLY_TOOL_NAMES = [
  "foundry_list_workspaces",
  "foundry_list_ontologies",
  "foundry_list_connector_kinds",
] as const;

const OPENVIKING_READ_ONLY_TOOL_NAMES = [
  "openviking_search",
  "openviking_list",
  "openviking_read",
  "openviking_health",
] as const;

const DEFAULT_PROMOTE_HARNESS = "claude-sdk";
const PROMOTE_HARNESSES = ["claude-sdk", "codex", "cursor", "pi"] as const;
const DEFAULT_PROMOTE_PROMPT =
  "You are a session-scoped editable agent created from Cubecloud Foundry so integration tools can be registered against this session.";

type HelixMcpStatus = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceHelixMcpStatus"]>
>;
type HelixMcpRegisterResult = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceHelixMcpRegister"]>
>;
type IntegrationState =
  | "loading"
  | "unavailable"
  | "no-session"
  | "authorization-required"
  | "authorization-unsupported"
  | "session-read-only"
  | "ready"
  | "registered"
  | "audit-failure"
  | "unsupported"
  | "out-of-scope"
  | "unauthenticated"
  | "error";

export default function IntegrationsPanel({
  baseUrl,
  sessionId,
  sessionMcpEditable = null,
  manifest = null,
  grantedScopes = [],
  onReload,
  onUseSession,
}: {
  baseUrl: string | null;
  sessionId: string | null;
  sessionMcpEditable?: boolean | null;
  manifest?: WorkspaceControlManifest | null;
  grantedScopes?: readonly string[];
  onReload?: () => Promise<void>;
  /** Operator-selected target session (e.g. right after promoting one).
   *  Never called automatically. */
  onUseSession?: (sessionId: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [status, setStatus] = useState<HelixMcpStatus | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [result, setResult] = useState<HelixMcpRegisterResult | null>(null);
  const [requestFailed, setRequestFailed] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [authorization, setAuthorization] = useState<{
    userCode: string;
    verificationUriComplete: string | null;
  } | null>(null);
  const [authorizationError, setAuthorizationError] = useState<string | null>(
    null,
  );
  const [promoting, setPromoting] = useState(false);
  const [promoteName, setPromoteName] = useState("");
  const [promoteHarness, setPromoteHarness] = useState(DEFAULT_PROMOTE_HARNESS);
  const [promoteModel, setPromoteModel] = useState("");
  const [promoteResult, setPromoteResult] = useState<{
    sessionId: string | null;
    agentId: string | null;
    error: string | null;
  } | null>(null);
  const [ovStatus, setOvStatus] = useState<HelixMcpStatus | null>(null);
  const [ovLoadingStatus, setOvLoadingStatus] = useState(true);
  const [ovStatusFailed, setOvStatusFailed] = useState(false);
  const [ovRegistering, setOvRegistering] = useState(false);
  const [ovConfirming, setOvConfirming] = useState(false);
  const [ovResult, setOvResult] = useState<HelixMcpRegisterResult | null>(null);
  const reviewButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const ovReviewButtonRef = useRef<HTMLButtonElement>(null);
  const ovConfirmButtonRef = useRef<HTMLButtonElement>(null);
  const ovRestoreReviewFocus = useRef(false);
  const restoreReviewFocus = useRef(false);
  const registrationAttempt = useRef(0);
  const authorizationAttempt = useRef(0);
  const activeDevicePoll = useRef<{
    origin: string;
    deviceCode: string;
  } | null>(null);

  const targetSessionId = sessionId?.trim() || null;
  const missingMcpScope = !grantedScopes.includes(WORKSPACE_MCP_MANAGE_SCOPE);
  const missingBundleScope = !grantedScopes.includes(
    WORKSPACE_BUNDLE_PROMOTE_SCOPE,
  );
  const requiresMcpAuthorization =
    manifest?.auth.enabled === true &&
    missingMcpScope &&
    manifest.auth.delegation === "device";
  const authorizationUnsupported =
    manifest?.auth.enabled === true &&
    missingMcpScope &&
    manifest.auth.delegation === "unsupported";
  const requiresBundleAuthorization =
    manifest?.auth.enabled === true &&
    missingBundleScope &&
    manifest.auth.delegation === "device";
  const bundleAuthorizationUnsupported =
    manifest?.auth.enabled === true &&
    missingBundleScope &&
    manifest.auth.delegation === "unsupported";
  const canPromote =
    baseUrl !== null &&
    sessionMcpEditable === false &&
    !requiresBundleAuthorization &&
    !bundleAuthorizationUnsupported &&
    promoteName.trim().length > 0 &&
    promoteModel.trim().length > 0 &&
    !promoting;

  useEffect(() => {
    let active = true;
    setLoadingStatus(true);
    setStatusFailed(false);
    setStatus(null);

    void window.hermesAPI
      .workspaceHelixMcpStatus()
      .then((nextStatus) => {
        if (!active) return;
        setStatus(nextStatus);
        setLoadingStatus(false);
      })
      .catch(() => {
        if (!active) return;
        setStatusFailed(true);
        setLoadingStatus(false);
      });

    return () => {
      active = false;
    };
  }, [baseUrl]);

  useEffect(() => {
    registrationAttempt.current += 1;
    setConfirming(false);
    setRegistering(false);
    setResult(null);
    setRequestFailed(false);
  }, [baseUrl, targetSessionId, sessionMcpEditable]);

  useEffect(() => {
    let active = true;
    setOvLoadingStatus(true);
    setOvStatusFailed(false);
    setOvStatus(null);
    setOvResult(null);
    const statusApi = window.hermesAPI.workspaceOpenvikingMcpStatus;
    if (typeof statusApi !== "function") {
      setOvStatusFailed(true);
      setOvLoadingStatus(false);
      return () => {
        active = false;
      };
    }
    void Promise.resolve(statusApi())
      .then((nextStatus) => {
        if (!active) return;
        setOvStatus(nextStatus);
        setOvLoadingStatus(false);
      })
      .catch(() => {
        if (!active) return;
        setOvStatusFailed(true);
        setOvLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, [baseUrl, targetSessionId, sessionMcpEditable]);

  async function registerOpenViking(): Promise<void> {
    if (
      !baseUrl ||
      !targetSessionId ||
      ovStatus?.available !== true ||
      sessionMcpEditable === false ||
      !ovConfirming ||
      ovRegistering
    ) {
      return;
    }
    setOvConfirming(false);
    setOvRegistering(true);
    setOvResult(null);
    try {
      const registerApi = window.hermesAPI.workspaceOpenvikingMcpRegister;
      if (typeof registerApi !== "function") {
        setOvResult({
          ok: false,
          registered: false,
          updated: false,
          alreadyPresent: false,
          status: null,
          reason: "server_error",
          error: "OpenViking MCP registration is not available in this build",
        });
        return;
      }
      const nextResult = await registerApi(baseUrl, targetSessionId);
      setOvResult(nextResult);
    } catch {
      setOvResult({
        ok: false,
        registered: false,
        updated: false,
        alreadyPresent: false,
        status: null,
        reason: "server_error",
        error: "OpenViking MCP registration request failed",
      });
    } finally {
      setOvRegistering(false);
    }
  }

  function usePromotedSession(): void {
    if (!promoteResult?.sessionId || !onUseSession) return;
    onUseSession(promoteResult.sessionId);
  }

  useEffect(() => {
    authorizationAttempt.current += 1;
    setAuthorizing(false);
    setAuthorization(null);
    setAuthorizationError(null);
    return () => {
      authorizationAttempt.current += 1;
      const active = activeDevicePoll.current;
      activeDevicePoll.current = null;
      if (active) {
        void window.hermesAPI
          .workspaceDevicePollCancel(active.origin, active.deviceCode)
          .catch(() => false);
      }
    };
  }, [baseUrl]);

  useEffect(() => {
    setOvConfirming(false);
    setOvRegistering(false);
    setOvResult(null);
  }, [baseUrl, targetSessionId, sessionMcpEditable]);

  useEffect(() => {
    if (ovConfirming) {
      ovConfirmButtonRef.current?.focus();
      return;
    }
    if (ovRestoreReviewFocus.current) {
      ovRestoreReviewFocus.current = false;
      ovReviewButtonRef.current?.focus();
    }
  }, [ovConfirming]);

  useEffect(() => {
    if (confirming) {
      confirmButtonRef.current?.focus();
      return;
    }
    if (restoreReviewFocus.current) {
      restoreReviewFocus.current = false;
      reviewButtonRef.current?.focus();
    }
  }, [confirming]);

  const state = resolveState({
    authorizing,
    baseUrl,
    loadingStatus,
    registering,
    requestFailed,
    authorizationUnsupported,
    requiresMcpAuthorization,
    result,
    sessionMcpEditable,
    sessionId: targetSessionId,
    status,
    statusFailed,
  });

  const brokerLabel = loadingStatus
    ? t("workspaceConsole.integrationsBrokerCheckingShort", {
        defaultValue: "Checking",
      })
    : state === "unsupported"
      ? t("workspaceConsole.integrationsBrokerUnsupportedShort", {
          defaultValue: "Broker unsupported",
        })
      : status?.available
        ? t("workspaceConsole.integrationsBrokerReady", {
            defaultValue: "Broker ready",
          })
        : t("workspaceConsole.integrationsBrokerUnavailableShort", {
            defaultValue: "Broker unavailable",
          });

  const copy = stateCopy(state, {
    authorizing,
    alreadyPresent:
      result?.reason === "already_present" &&
      result.alreadyPresent === true &&
      result.registered === false &&
      result.updated === false,
    updated: result?.reason === "updated" || result?.updated === true,
    registering,
    t,
  });
  const controlledErrorDetail =
    result?.reason === "session_read_only"
      ? t("workspaceConsole.integrationsSessionReadOnlyHint", {
          defaultValue:
            "The selected session is bound to a built-in read-only agent. Use a session-scoped editable agent before registering.",
        })
      : null;

  const canReview =
    state === "ready" &&
    !requiresMcpAuthorization &&
    baseUrl !== null &&
    targetSessionId !== null &&
    status?.available === true;

  function openConfirmation(): void {
    if (!canReview) return;
    setResult(null);
    setRequestFailed(false);
    setConfirming(true);
  }

  function cancelConfirmation(): void {
    restoreReviewFocus.current = true;
    setConfirming(false);
  }

  const canReviewOpenViking =
    baseUrl !== null &&
    targetSessionId !== null &&
    ovStatus?.available === true &&
    sessionMcpEditable !== false &&
    !ovRegistering;

  function openOpenVikingConfirmation(): void {
    if (!canReviewOpenViking) return;
    setOvResult(null);
    setOvConfirming(true);
  }

  function cancelOpenVikingConfirmation(): void {
    ovRestoreReviewFocus.current = true;
    setOvConfirming(false);
  }

  async function confirmRegistration(): Promise<void> {
    if (
      !baseUrl ||
      !targetSessionId ||
      !status?.available ||
      sessionMcpEditable === false ||
      !confirming ||
      registering
    ) {
      return;
    }

    const attempt = ++registrationAttempt.current;
    setConfirming(false);
    setRegistering(true);
    setRequestFailed(false);
    setResult(null);

    try {
      const nextResult = await window.hermesAPI.workspaceHelixMcpRegister(
        baseUrl,
        targetSessionId,
      );
      if (registrationAttempt.current === attempt) {
        setResult(nextResult);
      }
    } catch {
      if (registrationAttempt.current === attempt) {
        setRequestFailed(true);
      }
    } finally {
      if (registrationAttempt.current === attempt) {
        setRegistering(false);
      }
    }
  }

  async function authorizeMcpAccess(): Promise<void> {
    if (!baseUrl || !requiresMcpAuthorization || authorizing) return;

    const attempt = ++authorizationAttempt.current;
    setAuthorizing(true);
    setAuthorization(null);
    setAuthorizationError(null);
    try {
      const next = await window.hermesAPI.workspaceDeviceAuthorize(baseUrl, {
        includeMcpScope: true,
        ...(grantedScopes.includes(WORKSPACE_BUNDLE_PROMOTE_SCOPE)
          ? { includeBundleScope: true }
          : {}),
      });
      if (authorizationAttempt.current !== attempt) return;
      if (!next.success || !next.deviceCode || !next.userCode) {
        setAuthorizationError(authorizationErrorCopy(next.reason, t));
        return;
      }

      const verificationUri =
        next.verificationUriComplete ?? next.verificationUri ?? baseUrl;
      setAuthorization({
        userCode: next.userCode,
        verificationUriComplete: next.verificationUriComplete,
      });
      await window.hermesAPI.openExternal(verificationUri);

      const activePoll = {
        origin: baseUrl,
        deviceCode: next.deviceCode,
      };
      activeDevicePoll.current = activePoll;
      const polled = await window.hermesAPI.workspaceDevicePoll(baseUrl, {
        deviceCode: next.deviceCode,
        interval: next.interval,
        expiresIn: next.expiresIn,
        expectedScopes: next.scopes,
      });
      if (activeDevicePoll.current === activePoll) {
        activeDevicePoll.current = null;
      }
      if (authorizationAttempt.current !== attempt) return;
      if (!polled.success) {
        setAuthorizationError(authorizationErrorCopy(polled.reason, t));
        setAuthorization(null);
        return;
      }

      setAuthorization(null);
      await onReload?.();
    } catch {
      if (authorizationAttempt.current === attempt) {
        setAuthorizationError(
          t("workspaceConsole.integrationsAuthorizeError", {
            defaultValue:
              "MCP access authorization failed. Check the workspace connection and try again.",
          }),
        );
      }
    } finally {
      if (authorizationAttempt.current === attempt) {
        setAuthorizing(false);
      }
    }
  }

  async function authorizeBundleAccess(): Promise<void> {
    if (!baseUrl || !requiresBundleAuthorization || authorizing) return;
    const attempt = ++authorizationAttempt.current;
    setAuthorizing(true);
    setAuthorization(null);
    setAuthorizationError(null);
    try {
      const next = await window.hermesAPI.workspaceDeviceAuthorize(baseUrl, {
        includeMcpScope: true,
        includeBundleScope: true,
      });
      if (authorizationAttempt.current !== attempt) return;
      if (!next.success || !next.deviceCode || !next.userCode) {
        setAuthorizationError(
          t("workspaceConsole.integrationsAuthorizeBundleError", {
            defaultValue:
              "Bundle access authorization failed. Check the workspace connection and try again.",
          }),
        );
        return;
      }
      const verificationUri =
        next.verificationUriComplete ?? next.verificationUri ?? baseUrl;
      setAuthorization({
        userCode: next.userCode,
        verificationUriComplete: next.verificationUriComplete,
      });
      await window.hermesAPI.openExternal(verificationUri);
      const activePoll = {
        origin: baseUrl,
        deviceCode: next.deviceCode,
      };
      activeDevicePoll.current = activePoll;
      const polled = await window.hermesAPI.workspaceDevicePoll(baseUrl, {
        deviceCode: next.deviceCode,
        interval: next.interval,
        expiresIn: next.expiresIn,
        expectedScopes: next.scopes,
      });
      if (activeDevicePoll.current === activePoll) {
        activeDevicePoll.current = null;
      }
      if (authorizationAttempt.current !== attempt) return;
      if (!polled.success) {
        setAuthorizationError(
          authorizationErrorCopy(polled.reason, t),
        );
        setAuthorization(null);
        return;
      }
      setAuthorization(null);
      await onReload?.();
    } catch {
      if (authorizationAttempt.current === attempt) {
        setAuthorizationError(
          t("workspaceConsole.integrationsAuthorizeBundleError", {
            defaultValue:
              "Bundle access authorization failed. Check the workspace connection and try again.",
          }),
        );
      }
    } finally {
      if (authorizationAttempt.current === attempt) {
        setAuthorizing(false);
      }
    }
  }

  async function promoteEditableAgent(): Promise<void> {
    if (
      !baseUrl ||
      !canPromote ||
      sessionMcpEditable !== false ||
      promoting
    ) {
      return;
    }
    const name = promoteName.trim();
    const model = promoteModel.trim();
    if (!name || !model) return;
    setPromoting(true);
    setPromoteResult(null);
    try {
      const result = await window.hermesAPI.agentBundlePromote(baseUrl, {
        name,
        prompt: DEFAULT_PROMOTE_PROMPT,
        harness: promoteHarness,
        model,
      });
      if (!result.success) {
        setPromoteResult({
          sessionId: null,
          agentId: null,
          error: result.error ?? "Agent promotion failed",
        });
        return;
      }
      setPromoteResult({
        sessionId: result.sessionId ?? null,
        agentId: result.agentId ?? null,
        error: null,
      });
      await onReload?.();
    } catch (error) {
      setPromoteResult({
        sessionId: null,
        agentId: null,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setPromoting(false);
    }
  }

  return (
    <>
    <section
      className="workspace-integrations"
      data-integration-state={state}
      aria-labelledby="workspace-integrations-title"
      aria-busy={state === "loading" || authorizing}
    >
      <header className="workspace-integrations-header">
        <div>
          <h2 id="workspace-integrations-title">
            {t("workspaceConsole.integrationsTitle", {
              defaultValue: "Helix Foundry integration",
            })}
          </h2>
          <p className="workspace-console-muted">
            {t("workspaceConsole.integrationsHint", {
              defaultValue:
                "Expose three read-only Foundry inventory tools to one workspace session.",
            })}
          </p>
        </div>
      </header>

      <dl className="workspace-integrations-facts">
        <div className="workspace-integrations-fact">
          <dt>
            {t("workspaceConsole.integrationsBroker", {
              defaultValue: "Broker",
            })}
          </dt>
          <dd>{brokerLabel}</dd>
        </div>
        {status?.url && (
          <div className="workspace-integrations-fact">
            <dt>
              {t("workspaceConsole.integrationsBrokerUrl", {
                defaultValue: "Broker URL",
              })}
            </dt>
            <dd>
              <code>{status.url}</code>
            </dd>
          </div>
        )}
        {targetSessionId && (
          <div className="workspace-integrations-fact">
            <dt>
              {t("workspaceConsole.integrationsSession", {
                defaultValue: "Target session",
              })}
            </dt>
            <dd>
              <code>{targetSessionId}</code>
            </dd>
          </div>
        )}
      </dl>

      <div
        className={`workspace-integrations-state ${
          isFailureState(state)
            ? "is-error"
            : state === "session-read-only"
              ? "is-read-only"
              : ""
        }`}
        role={isFailureState(state) ? "alert" : "status"}
        aria-live={isFailureState(state) ? "assertive" : "polite"}
      >
        <h3>{copy.title}</h3>
        <p>{copy.description}</p>
      </div>

      {controlledErrorDetail && (
        <p className="workspace-integrations-error-detail">
          {controlledErrorDetail}
        </p>
      )}

      {state === "session-read-only" && baseUrl && sessionMcpEditable === false && (
        <section
          className="workspace-integrations-promote"
          aria-labelledby="workspace-integrations-promote-title"
        >
          <h3 id="workspace-integrations-promote-title">
            {t("workspaceConsole.integrationsPromoteTitle", {
              defaultValue: "Create an editable session agent",
            })}
          </h3>
          <p className="workspace-console-muted">
            {t("workspaceConsole.integrationsPromoteHint", {
              defaultValue:
                "The selected session is bound to a built-in read-only agent. Promote a new session-scoped agent from a small bundle; the new session becomes the target for Helix registration.",
            })}
          </p>
          {requiresBundleAuthorization ? (
            <>
              <p className="workspace-console-muted">
                {t("workspaceConsole.integrationsPromoteNeedBundleScope", {
                  defaultValue:
                    "Create an editable agent needs the workspace.bundle.promote scope on the current credential.",
                })}
              </p>
              <div className="workspace-integrations-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={authorizing}
                  onClick={() => void authorizeBundleAccess()}
                >
                  {authorizing
                    ? t("workspaceConsole.integrationsAuthorizingMcp", {
                        defaultValue: "Authorizing MCP access",
                      })
                    : t("workspaceConsole.integrationsAuthorizeBundle", {
                        defaultValue: "Authorize bundle access",
                      })}
                </button>
              </div>
            </>
          ) : bundleAuthorizationUnsupported ? (
            <p className="workspace-integrations-error-detail">
              {t("workspaceConsole.integrationsPromoteUnsupported", {
                defaultValue:
                  "This workspace does not offer delegated bundle-promotion authorization.",
              })}
            </p>
          ) : (
            <>
              <div className="workspace-integrations-promote-fields">
                <label className="workspace-integrations-promote-field">
                  <span>
                    {t("workspaceConsole.integrationsPromoteName", {
                      defaultValue: "Agent name",
                    })}
                  </span>
                  <input
                    type="text"
                    value={promoteName}
                    onChange={(event) => setPromoteName(event.target.value)}
                    placeholder="helix-editor"
                    disabled={promoting}
                  />
                </label>
                <label className="workspace-integrations-promote-field">
                  <span>
                    {t("workspaceConsole.integrationsPromoteHarness", {
                      defaultValue: "Harness",
                    })}
                  </span>
                  <select
                    value={promoteHarness}
                    onChange={(event) =>
                      setPromoteHarness(event.target.value)
                    }
                    disabled={promoting}
                  >
                    {PROMOTE_HARNESSES.map((harness) => (
                      <option key={harness} value={harness}>
                        {harness}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="workspace-integrations-promote-field">
                  <span>
                    {t("workspaceConsole.integrationsPromoteModel", {
                      defaultValue: "Model",
                    })}
                  </span>
                  <input
                    type="text"
                    value={promoteModel}
                    onChange={(event) => setPromoteModel(event.target.value)}
                    placeholder="hermes-agent"
                    disabled={promoting}
                  />
                </label>
              </div>
              <div className="workspace-integrations-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!canPromote}
                  onClick={() => void promoteEditableAgent()}
                >
                  {promoting
                    ? t("workspaceConsole.integrationsPromoting", {
                        defaultValue: "Creating editable agent…",
                      })
                    : t("workspaceConsole.integrationsPromoteAction", {
                        defaultValue: "Create editable agent",
                      })}
                </button>
              </div>
              {promoteResult?.error && (
                <p className="workspace-integrations-error-detail" role="alert">
                  {promoteResult.error}
                </p>
              )}
              {promoteResult?.sessionId && !promoteResult.error && (
                <p className="workspace-integrations-promote-success" role="status">
                  {t("workspaceConsole.integrationsPromoteSuccess", {
                    defaultValue:
                      "Editable agent created (session {{sessionId}}). Choose it in Sessions and agents, then register Helix Foundry.",
                    sessionId: promoteResult.sessionId,
                  })}
                </p>
              )}
              {promoteResult?.sessionId && !promoteResult.error && onUseSession && (
                <div className="workspace-integrations-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={usePromotedSession}
                  >
                    {t("workspaceConsole.integrationsPromoteUseSession", {
                      defaultValue: "Use this session for integrations",
                    })}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {result?.ok && result.auditError && (
        <p className="workspace-console-warning" role="status">
          {t("workspaceConsole.appliedNotAudited", {
            defaultValue:
              "This action was applied but not audited. The audit record could not be saved.",
          })}
        </p>
      )}

      {status?.available && status.url && (
        <p className="workspace-integrations-token-note">
          {t("workspaceConsole.integrationsTokenHint", {
            defaultValue:
              "The broker token remains in the desktop and is never shown or entered here.",
          })}
        </p>
      )}

      {authorizationError && (
        <p className="workspace-integrations-authorization-error" role="alert">
          {authorizationError}
        </p>
      )}

      {authorization && state === "authorization-required" && (
        <section
          className="workspace-integrations-authorization"
          aria-label={t("workspaceConsole.integrationsAuthorizePendingLabel", {
            defaultValue: "MCP access authorization pending",
          })}
        >
          <p>
            {t("workspaceConsole.integrationsAuthorizePendingHint", {
              defaultValue:
                "Approve the request in the browser. Keep this panel open while the desktop waits for consent.",
            })}
          </p>
          <code className="workspace-integrations-authorization-code">
            {authorization.userCode}
          </code>
          {authorization.verificationUriComplete && (
            <div className="workspace-integrations-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() =>
                  window.hermesAPI.openExternal(
                    authorization.verificationUriComplete!,
                  )
                }
              >
                {t("workspaceConsole.integrationsAuthorizeOpenBrowser", {
                  defaultValue: "Open approval page",
                })}
              </button>
            </div>
          )}
        </section>
      )}

      {!confirming && state === "authorization-required" && (
        <div className="workspace-integrations-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={authorizing}
            onClick={() => void authorizeMcpAccess()}
          >
            {authorizing
              ? t("workspaceConsole.integrationsAuthorizingMcp", {
                  defaultValue: "Authorizing MCP access",
                })
              : t("workspaceConsole.integrationsAuthorizeMcp", {
                  defaultValue: "Authorize MCP access",
                })}
          </button>
        </div>
      )}

      {!confirming &&
        state !== "registered" &&
        state !== "authorization-required" && (
          <div className="workspace-integrations-actions">
            <button
              ref={reviewButtonRef}
              type="button"
              className="btn btn-secondary"
              disabled={!canReview}
              onClick={openConfirmation}
            >
              {t("workspaceConsole.integrationsReview", {
                defaultValue: "Review registration",
              })}
            </button>
          </div>
        )}

      {confirming && targetSessionId && (
        <div
          className="workspace-integrations-confirmation"
          role="group"
          aria-labelledby="workspace-integrations-confirm-title"
        >
          <h3 id="workspace-integrations-confirm-title">
            {t("workspaceConsole.integrationsConfirmTitle", {
              defaultValue: "Confirm Helix Foundry registration",
            })}
          </h3>
          <p>
            {t("workspaceConsole.integrationsConfirmTarget", {
              defaultValue: "Target workspace session:",
            })}{" "}
            <code>{targetSessionId}</code>
          </p>
          <p>
            {t("workspaceConsole.integrationsConfirmHint", {
              defaultValue:
                "Create or refresh the broker registration with the current URL and credential, using exactly these read-only tools:",
            })}
          </p>
          <ul
            className="workspace-integrations-tools"
            aria-label={t("workspaceConsole.integrationsReadOnlyTools", {
              defaultValue: "Read-only tools",
            })}
          >
            {READ_ONLY_TOOL_NAMES.map((toolName) => (
              <li key={toolName}>
                <code>{toolName}</code>
              </li>
            ))}
          </ul>
          <div className="workspace-integrations-actions">
            <button
              ref={confirmButtonRef}
              type="button"
              className="btn btn-primary"
              onClick={() => void confirmRegistration()}
            >
              {t("workspaceConsole.integrationsConfirm", {
                defaultValue: "Confirm registration",
              })}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={cancelConfirmation}
            >
              {t("workspaceConsole.cancel", {
                defaultValue: "Cancel",
              })}
            </button>
          </div>
        </div>
      )}
    </section>
    <section
      className="workspace-integrations workspace-openviking-mcp"
      aria-labelledby="workspace-openviking-mcp-title"
      aria-busy={ovLoadingStatus || ovRegistering}
    >
      <header className="workspace-integrations-header">
        <div>
          <h2 id="workspace-openviking-mcp-title">
            {t("workspaceConsole.openvikingMcpTitle", {
              defaultValue: "OpenViking context database integration",
            })}
          </h2>
          <p className="workspace-console-muted">
            {t("workspaceConsole.openvikingMcpHint", {
              defaultValue:
                "Expose four read-only OpenViking tools to one workspace session. The API key stays in the desktop config.",
            })}
          </p>
        </div>
      </header>

      <div
        className="workspace-integrations-state"
        role="group"
        aria-label={t("workspaceConsole.openvikingMcpStatusLabel", {
          defaultValue: "OpenViking broker status",
        })}
      >
        <h3>
          {ovLoadingStatus
            ? t("workspaceConsole.openvikingMcpChecking", {
                defaultValue: "Checking OpenViking broker",
              })
            : ovStatusFailed || !ovStatus
              ? t("workspaceConsole.openvikingMcpStatusFailed", {
                  defaultValue: "OpenViking broker status unavailable",
                })
              : !ovStatus.available
                ? t("workspaceConsole.openvikingMcpUnavailable", {
                    defaultValue: "OpenViking broker unavailable",
                  })
                : t("workspaceConsole.openvikingMcpReady", {
                    defaultValue: "OpenViking broker ready",
                  })}
        </h3>
        {ovStatus?.url && (
          <p className="workspace-console-muted">
            <code>{ovStatus.url}</code>
          </p>
        )}
        {ovStatus?.available && (
          <ul
            className="workspace-integrations-tools"
            aria-label={t("workspaceConsole.openvikingMcpToolsLabel", {
              defaultValue: "Read-only OpenViking tools",
            })}
          >
            {OPENVIKING_READ_ONLY_TOOL_NAMES.map((toolName) => (
              <li key={toolName}>
                <code>{toolName}</code>
              </li>
            ))}
          </ul>
        )}
      </div>

      {ovResult && (
        <p
          className="workspace-integrations-error-detail"
          role={ovResult.ok ? "status" : "alert"}
        >
          {ovResult.ok
            ? t("workspaceConsole.openvikingMcpRegistered", {
                defaultValue: "OpenViking MCP registered on the selected session.",
              })
            : (ovResult.error ??
              t("workspaceConsole.openvikingMcpRegisterFailed", {
                defaultValue: "OpenViking MCP registration failed.",
              }))}
        </p>
      )}

      {ovResult?.ok && ovResult.auditError && (
        <p className="workspace-console-warning" role="status">
          {t("workspaceConsole.appliedNotAudited", {
            defaultValue:
              "This action was applied but not audited. The audit record could not be saved.",
          })}
        </p>
      )}

      {sessionMcpEditable === false && (
        <p className="workspace-integrations-error-detail">
          {t("workspaceConsole.openvikingMcpReadOnly", {
            defaultValue:
              "The selected session is bound to a built-in read-only agent. Create an editable agent above first.",
          })}
        </p>
      )}

      {!ovConfirming && sessionMcpEditable !== false && (
        <div className="workspace-integrations-actions">
          <button
            ref={ovReviewButtonRef}
            type="button"
            className="btn btn-secondary"
            disabled={!canReviewOpenViking}
            onClick={openOpenVikingConfirmation}
          >
            {ovRegistering
              ? t("workspaceConsole.openvikingMcpRegistering", {
                  defaultValue: "Registering OpenViking MCP…",
                })
              : t("workspaceConsole.openvikingMcpReview", {
                  defaultValue: "Review OpenViking registration",
                })}
          </button>
        </div>
      )}

      {ovConfirming && targetSessionId && (
        <div
          className="workspace-integrations-confirmation"
          role="group"
          aria-labelledby="workspace-openviking-mcp-confirm-title"
        >
          <h3 id="workspace-openviking-mcp-confirm-title">
            {t("workspaceConsole.openvikingMcpConfirmTitle", {
              defaultValue: "Confirm OpenViking MCP registration",
            })}
          </h3>
          <p>
            {t("workspaceConsole.integrationsConfirmTarget", {
              defaultValue: "Target workspace session:",
            })}{" "}
            <code>{targetSessionId}</code>
          </p>
          <p>
            {t("workspaceConsole.openvikingMcpConfirmHint", {
              defaultValue:
                "Register the read-only OpenViking broker with exactly these tools:",
            })}
          </p>
          <ul
            className="workspace-integrations-tools"
            aria-label={t("workspaceConsole.openvikingMcpToolsLabel", {
              defaultValue: "Read-only OpenViking tools",
            })}
          >
            {OPENVIKING_READ_ONLY_TOOL_NAMES.map((toolName) => (
              <li key={toolName}>
                <code>{toolName}</code>
              </li>
            ))}
          </ul>
          <div className="workspace-integrations-actions">
            <button
              ref={ovConfirmButtonRef}
              type="button"
              className="btn btn-primary"
              disabled={ovRegistering}
              onClick={() => void registerOpenViking()}
            >
              {ovRegistering
                ? t("workspaceConsole.openvikingMcpRegistering", {
                    defaultValue: "Registering OpenViking MCP…",
                  })
                : t("workspaceConsole.openvikingMcpConfirm", {
                    defaultValue: "Confirm OpenViking registration",
                  })}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={ovRegistering}
              onClick={cancelOpenVikingConfirmation}
            >
              {t("workspaceConsole.cancel", { defaultValue: "Cancel" })}
            </button>
          </div>
        </div>
      )}
    </section>
    </>
  );
}

function resolveState({
  authorizing,
  baseUrl,
  loadingStatus,
  registering,
  requestFailed,
  authorizationUnsupported,
  requiresMcpAuthorization,
  result,
  sessionMcpEditable,
  sessionId,
  status,
  statusFailed,
}: {
  authorizing: boolean;
  baseUrl: string | null;
  loadingStatus: boolean;
  registering: boolean;
  requestFailed: boolean;
  authorizationUnsupported: boolean;
  requiresMcpAuthorization: boolean;
  result: HelixMcpRegisterResult | null;
  sessionMcpEditable: boolean | null;
  sessionId: string | null;
  status: HelixMcpStatus | null;
  statusFailed: boolean;
}): IntegrationState {
  if (loadingStatus) return "loading";
  if (authorizing) return "authorization-required";
  if (registering) return "loading";
  if (statusFailed || !status) return "error";
  if (!status.available) return "unavailable";
  if (!status.url || !advertisesExpectedTools(status.toolNames)) {
    return "unsupported";
  }
  if (!baseUrl) return "error";
  if (!sessionId) return "no-session";
  if (sessionMcpEditable === false) return "session-read-only";
  if (authorizationUnsupported) return "authorization-unsupported";
  if (requiresMcpAuthorization) return "authorization-required";
  if (requestFailed) return "error";
  if (result?.reason === "broker_unavailable") return "unavailable";
  if (result?.reason === "audit_failure") return "audit-failure";
  if (result?.reason === "out_of_scope") return "out-of-scope";
  if (result?.reason === "unauthenticated") return "unauthenticated";
  if (result?.ok) return "registered";
  if (result) return "error";
  return "ready";
}

function advertisesExpectedTools(toolNames: string[]): boolean {
  return (
    toolNames.length === READ_ONLY_TOOL_NAMES.length &&
    READ_ONLY_TOOL_NAMES.every((toolName) => toolNames.includes(toolName))
  );
}

function isFailureState(state: IntegrationState): boolean {
  return (
    state === "unavailable" ||
    state === "audit-failure" ||
    state === "unsupported" ||
    state === "authorization-unsupported" ||
    state === "out-of-scope" ||
    state === "unauthenticated" ||
    state === "error"
  );
}

function authorizationErrorCopy(
  reason: string | undefined,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (reason === "access_denied") {
    return t("workspaceConsole.integrationsAuthorizeDenied", {
      defaultValue: "MCP access was denied in the browser.",
    });
  }
  if (reason === "expired_token") {
    return t("workspaceConsole.integrationsAuthorizeExpired", {
      defaultValue: "The MCP authorization code expired. Start again.",
    });
  }
  if (reason === "invalid_client") {
    return t("workspaceConsole.integrationsAuthorizeBadSecret", {
      defaultValue:
        "The workspace rejected this client. Check the configured client secret.",
    });
  }
  return t("workspaceConsole.integrationsAuthorizeError", {
    defaultValue:
      "MCP access authorization failed. Check the workspace connection and try again.",
  });
}

function stateCopy(
  state: IntegrationState,
  {
    alreadyPresent,
    authorizing,
    registering,
    t,
    updated,
  }: {
    alreadyPresent: boolean;
    authorizing: boolean;
    registering: boolean;
    t: (key: string, options?: Record<string, unknown>) => string;
    updated: boolean;
  },
): { title: string; description: string } {
  if (state === "loading") {
    return registering
      ? {
          title: t("workspaceConsole.integrationsRegistering", {
            defaultValue: "Registering integration",
          }),
          description: t("workspaceConsole.integrationsRegisteringHint", {
            defaultValue:
              "Writing the read-only broker registration to the selected session.",
          }),
        }
      : {
          title: t("workspaceConsole.integrationsLoading", {
            defaultValue: "Checking Helix Foundry broker status",
          }),
          description: t("workspaceConsole.integrationsLoadingHint", {
            defaultValue:
              "Reading local broker availability. No workspace write is performed.",
          }),
        };
  }
  if (state === "unavailable") {
    return {
      title: t("workspaceConsole.integrationsUnavailable", {
        defaultValue: "Helix Foundry broker unavailable.",
      }),
      description: t("workspaceConsole.integrationsUnavailableHint", {
        defaultValue:
          "Start the Helix Foundry integration service, then reopen this panel.",
      }),
    };
  }
  if (state === "no-session") {
    return {
      title: t("workspaceConsole.integrationsNoSession", {
        defaultValue: "No session selected",
      }),
      description: t("workspaceConsole.integrationsNoSessionHint", {
        defaultValue:
          "Choose Use for integrations in Sessions and agents. A session is never selected automatically.",
      }),
    };
  }
  if (state === "unsupported") {
    return {
      title: t("workspaceConsole.integrationsUnsupported", {
        defaultValue: "Helix Foundry broker contract unsupported",
      }),
      description: t("workspaceConsole.integrationsUnsupportedHint", {
        defaultValue:
          "The broker does not advertise the required read-only Foundry tools.",
      }),
    };
  }
  if (state === "authorization-required") {
    return authorizing
      ? {
          title: t("workspaceConsole.integrationsAuthorizingMcp", {
            defaultValue: "Authorizing MCP access",
          }),
          description: t("workspaceConsole.integrationsAuthorizingMcpHint", {
            defaultValue:
              "Complete the browser consent. The desktop will then refresh the workspace session without registering anything automatically.",
          }),
        }
      : {
          title: t("workspaceConsole.integrationsMcpRequired", {
            defaultValue: "MCP access required",
          }),
          description: t("workspaceConsole.integrationsMcpRequiredHint", {
            defaultValue:
              "Authorize workspace.mcp.manage before registering the Helix Foundry broker for a shared workspace session.",
          }),
        };
  }
  if (state === "authorization-unsupported") {
    return {
      title: t("workspaceConsole.integrationsAuthorizationUnsupported", {
        defaultValue: "MCP authorization unavailable",
      }),
      description: t(
        "workspaceConsole.integrationsAuthorizationUnsupportedHint",
        {
          defaultValue:
            "This workspace auth mode cannot grant MCP access through the desktop. Ask the operator to grant workspace.mcp.manage with an existing server-side credential or enable accounts device authorization.",
        },
      ),
    };
  }
  if (state === "ready") {
    return {
      title: t("workspaceConsole.integrationsReady", {
        defaultValue: "Ready to register",
      }),
      description: t("workspaceConsole.integrationsReadyHint", {
        defaultValue:
          "Review the selected session and the exact read-only tool list before confirming.",
      }),
    };
  }
  if (state === "session-read-only") {
    return {
      title: t("workspaceConsole.integrationsSessionReadOnly", {
        defaultValue: "Bound agent is read-only",
      }),
      description: t("workspaceConsole.integrationsSessionReadOnlyHint", {
        defaultValue:
          "The selected session is bound to a built-in read-only agent. Use a session-scoped editable agent before registering.",
      }),
    };
  }

  if (state === "registered") {
    if (updated) {
      return {
        title: t("workspaceConsole.integrationsUpdated", {
          defaultValue: "Integration updated",
        }),
        description: t("workspaceConsole.integrationsUpdatedHint", {
          defaultValue:
            "The selected session now uses the current Helix Foundry broker URL and credential.",
        }),
      };
    }
    return alreadyPresent
      ? {
          title: t("workspaceConsole.integrationsAlreadyRegistered", {
            defaultValue: "Integration already registered",
          }),
          description: t("workspaceConsole.integrationsRegisteredHint", {
            defaultValue:
              "The selected session already has the three read-only Helix Foundry tools.",
          }),
        }
      : {
          title: t("workspaceConsole.integrationsRegistered", {
            defaultValue: "Integration registered",
          }),
          description: t("workspaceConsole.integrationsRegisteredHint", {
            defaultValue:
              "The selected session now has the three read-only Helix Foundry tools.",
          }),
        };
  }

  if (state === "audit-failure") {
    return {
      title: t("workspaceConsole.integrationsAuditFailure", {
        defaultValue: "Registration not applied",
      }),
      description: t("workspaceConsole.integrationsAuditFailureHint", {
        defaultValue:
          "Registration stopped before the workspace write because its audit preflight record could not be saved.",
      }),
    };
  }

  if (state === "out-of-scope") {
    return {
      title: t("workspaceConsole.integrationsOutOfScope", {
        defaultValue: "Registration outside delegated scope",
      }),
      description: t("workspaceConsole.integrationsOutOfScopeHint", {
        defaultValue:
          "The current workspace credential cannot manage MCP servers for this session.",
      }),
    };
  }

  if (state === "unauthenticated") {
    return {
      title: t("workspaceConsole.integrationsUnauthenticated", {
        defaultValue: "Workspace sign-in required",
      }),
      description: t("workspaceConsole.integrationsUnauthenticatedHint", {
        defaultValue:
          "Sign in on the Identity tab, then try the registration again.",
      }),
    };
  }
  return {
    title: t("workspaceConsole.integrationsError", {
      defaultValue: "Registration failed",
    }),
    description: t("workspaceConsole.integrationsErrorHint", {
      defaultValue:
        "Review broker status, workspace connectivity, and control contract compatibility before trying again.",
    }),
  };
}

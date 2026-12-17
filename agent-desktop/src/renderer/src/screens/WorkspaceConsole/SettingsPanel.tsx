// Settings panel - env provision preview (M2) + the governance session id.
//
// The renderer only asks the guarded main/kernel bridge for a dry run. It
// never writes a path; trusted callers keep that API for future operator
// workflows. The secret input is cleared as soon as the preview attempt ends.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useState } from "react";
import { useI18n } from "../../components/useI18n";
import type { WorkspaceConsoleState } from "./useWorkspaceConsoleData";

export default function SettingsPanel({
  data,
  sessionId,
  onSessionId,
}: {
  data: WorkspaceConsoleState;
  sessionId: string | null;
  onSessionId: (value: string | null) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [hermesUrl, setHermesUrl] = useState("");
  const [hermesKey, setHermesKey] = useState("");
  const [localSingleUser, setLocalSingleUser] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [mcpStatus, setMcpStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const workspaceBaseUrl = data.probe?.baseUrl ?? "";

  const provision = async (): Promise<void> => {
    if (!workspaceBaseUrl) return;
    setBusy(true);
    setStatus(null);
    setPreview(null);
    setCopied(false);
    setCopyError(null);
    try {
      const res = await window.hermesAPI.workspaceProvisionEnv({
        workspaceBaseUrl,
        hermesBaseUrl: hermesUrl || null,
        hermesApiKey: hermesKey || null,
        localSingleUser,
      });
      if (res.error) {
        setStatus(res.error);
      } else {
        setPreview(res.env);
        setStatus("previewed");
      }
    } catch (err) {
      setStatus(String(err));
    } finally {
      setHermesKey("");
      setBusy(false);
    }
  };

  const copyPreview = async (): Promise<void> => {
    if (!preview) return;
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(preview);
      setCopied(true);
    } catch (err) {
      setCopied(false);
      setCopyError(String(err));
    }
  };

  const registerXerjMcp = async (): Promise<void> => {
    setBusy(true);
    setMcpStatus(null);
    try {
      const res = await window.hermesAPI.registerXerjMcp();
      setMcpStatus(res.ok ? "installed" : (res.error ?? "blocked"));
    } catch (err) {
      setMcpStatus(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="workspace-console-panel">
      <div className="workspace-console-card">
        <p className="workspace-console-muted">
          {t("workspaceConsole.provisionHint", {
            defaultValue:
              "Generates a read-only env preview. No files are written; copy the preview only into a trusted operator workflow.",
          })}
        </p>
        <label htmlFor="provisionHermesUrl">
          {t("workspaceConsole.provisionHermesUrl", {
            defaultValue: "Hermes gateway URL",
          })}
        </label>
        <input
          id="provisionHermesUrl"
          className="workspace-console-input"
          aria-label="provisionHermesUrl"
          value={hermesUrl}
          onChange={(e) => setHermesUrl(e.target.value)}
        />
        <label htmlFor="provisionHermesKey">
          {t("workspaceConsole.provisionHermesKey", {
            defaultValue: "Hermes API key",
          })}
        </label>
        <input
          id="provisionHermesKey"
          className="workspace-console-input"
          type="password"
          aria-label="provisionHermesKey"
          value={hermesKey}
          onChange={(e) => setHermesKey(e.target.value)}
        />
        <label>
          <input
            type="checkbox"
            checked={localSingleUser}
            onChange={(e) => setLocalSingleUser(e.target.checked)}
          />{" "}
          {t("workspaceConsole.provisionLocalSingleUser", {
            defaultValue: "Single-user local mode",
          })}
        </label>
        <button
          className="btn btn-primary"
          disabled={busy || !workspaceBaseUrl}
          onClick={() => void provision()}
        >
          {t("workspaceConsole.provisionWrite", {
            defaultValue: "Generate preview",
          })}
        </button>
        {status && (
          <p
            className="workspace-console-muted"
            role="status"
            aria-live="polite"
          >
            {status === "previewed"
              ? t("workspaceConsole.provisionNoWrite", {
                  defaultValue: "Preview only: no files were written.",
                })
              : status}
          </p>
        )}
        {preview !== null && (
          <>
            <label htmlFor="provisionEnvPreview">
              {t("workspaceConsole.provisionPreviewLabel", {
                defaultValue: "Generated env preview",
              })}
            </label>
            <textarea
              id="provisionEnvPreview"
              className="workspace-console-input"
              readOnly
              rows={8}
              spellCheck={false}
              value={preview}
            />
            <button
              className="btn btn-secondary"
              disabled={!preview}
              onClick={() => void copyPreview()}
            >
              {copied
                ? t("workspaceConsole.provisionCopied", {
                    defaultValue: "Copied",
                  })
                : t("workspaceConsole.provisionCopy", {
                    defaultValue: "Copy env",
                  })}
            </button>
            {copyError && (
              <p className="workspace-console-error">{copyError}</p>
            )}
          </>
        )}
      </div>

      <div className="workspace-console-card">
        <p className="workspace-console-muted">
          {t("workspaceConsole.xerjMcpHint", {
            defaultValue:
              "Installs an MCP entry for XERJ (`xerj mcp`) using your saved XERJ config.",
          })}
        </p>
        <button
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => void registerXerjMcp()}
        >
          {t("workspaceConsole.xerjMcpInstall", {
            defaultValue: "Install XERJ MCP",
          })}
        </button>
        {mcpStatus && (
          <p className="workspace-console-muted">
            {mcpStatus === "installed"
              ? t("workspaceConsole.xerjMcpInstalled", {
                  defaultValue: "XERJ MCP installed",
                })
              : mcpStatus}
          </p>
        )}
      </div>

      <div className="workspace-console-card">
        <label htmlFor="governanceSession">
          {t("workspaceConsole.approvalsTitle", { defaultValue: "Approval inbox" })}
          {" - session id"}
        </label>
        <input
          id="governanceSession"
          className="workspace-console-input"
          aria-label="governanceSession"
          placeholder="session id"
          value={sessionId ?? ""}
          onChange={(e) => onSessionId(e.target.value || null)}
        />
      </div>
    </div>
  );
}

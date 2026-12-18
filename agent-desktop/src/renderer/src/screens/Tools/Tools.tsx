import React, { useState, useEffect, useCallback, Suspense } from "react";
import { useI18n } from "../../components/useI18n";
import {
  Refresh,
  CheckCircle,
  XCircle,
  Alert as AlertIcon,
} from "../../assets/icons";
import { ManagedAppsPanel } from "../../components/ManagedAppsPanel";
import { splitShellArgs } from "../../../../shared/officecli-args";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Banner } from "@astryxdesign/core/Banner";
const OfficeCliSheetView = React.lazy(() =>
  import("../../components/OfficeCliSheetView").then((m) => ({
    default: m.OfficeCliSheetView,
  })),
);

interface ToolsetInfo {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
}

interface AgentReachChannel {
  name: string;
  status: "ok" | "error" | "not-configured";
  backend: string | null;
  detail: string | null;
}

interface AgentReachStatus {
  installed: boolean;
  version: string | null;
  detectedCommand: string | null;
  channels: AgentReachChannel[];
  error: string | null;
}

interface ToolsProps {
  profile?: string;
}

// SVG icons per toolset key
const TOOL_ICONS: Record<string, React.JSX.Element> = {
  web: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  ),
  browser: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18M9 3v6" />
    </svg>
  ),
  terminal: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="m7 10 3 3-3 3M13 16h4" />
    </svg>
  ),
  file: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" />
    </svg>
  ),
  code_execution: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
      <line x1="14" y1="4" x2="10" y2="20" />
    </svg>
  ),
  vision: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
  image_gen: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <path d="m21 15-5-5L5 21" />
    </svg>
  ),
  tts: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  ),
  skills: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M19.439 7.85c-.049.322.059.648.289.878l1.568 1.568c.47.47.706 1.087.706 1.704s-.235 1.233-.706 1.704l-1.611 1.611a.98.98 0 0 1-.837.276c-.47-.07-.802-.48-.968-.925a2.501 2.501 0 1 0-3.214 3.214c.446.166.855.497.925.968a.979.979 0 0 1-.276.837l-1.61 1.61a2.404 2.404 0 0 1-1.705.707 2.402 2.402 0 0 1-1.704-.706l-1.568-1.568a1.026 1.026 0 0 0-.877-.29c-.493.074-.84.504-1.02.968a2.5 2.5 0 1 1-3.237-3.237c.464-.18.894-.527.967-1.02a1.026 1.026 0 0 0-.289-.877l-1.568-1.568A2.402 2.402 0 0 1 1.998 12c0-.617.236-1.234.706-1.704L4.315 8.685a.98.98 0 0 1 .837-.276c.47.07.802.48.968.925a2.501 2.501 0 1 0 3.214-3.214c-.446-.166-.855-.497-.925-.968a.979.979 0 0 1 .276-.837l1.61-1.61a2.404 2.404 0 0 1 1.705-.707c.617 0 1.234.236 1.704.706l1.568 1.568c.23.23.556.338.877.29.493-.074.84-.504 1.02-.968a2.5 2.5 0 1 1 3.237 3.237c-.464.18-.894.527-.967 1.02z" />
    </svg>
  ),
  memory: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z" />
      <path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z" />
      <path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4" />
    </svg>
  ),
  session_search: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
      <path d="M11 8v6M8 11h6" />
    </svg>
  ),
  clarify: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  ),
  delegation: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  cronjob: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  ),
  moa: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 2L2 7l10 5 10-5-10-5z" />
      <path d="M2 17l10 5 10-5" />
      <path d="M2 12l10 5 10-5" />
    </svg>
  ),
  todo: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 11l3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </svg>
  ),
};

function ToolIcon({ toolKey }: { toolKey: string }): React.JSX.Element {
  return (
    <div className="tools-card-icon">
      {TOOL_ICONS[toolKey] || (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
        </svg>
      )}
    </div>
  );
}

function Tools({ profile }: ToolsProps): React.JSX.Element {
  const { t } = useI18n();
  const [toolsets, setToolsets] = useState<ToolsetInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [agentReach, setAgentReach] = useState<AgentReachStatus | null>(null);
  const [agentReachLoading, setAgentReachLoading] = useState(false);
  const [last30days, setLast30days] = useState<{
    found: boolean;
    scriptPath: string | null;
    cliOnPath: boolean;
    version: string | null;
  } | null>(null);
  const [gbrain, setGbrain] = useState<{
    installed: boolean;
    healthy: boolean;
    version: string | null;
    failingChecks: number;
    totalChecks: number;
    summary: string;
  } | null>(null);
  const [browserHarness, setBrowserHarness] = useState<{
    installed: boolean;
    detectedCommand: string | null;
    doctorOk: boolean | null;
    doctorOutput: string | null;
  } | null>(null);
  const [officecli, setOfficecli] = useState<{
    installed: boolean;
    detectedCommand: string | null;
  } | null>(null);
  const [officeCliFile, setOfficeCliFile] = useState("");
  const [officeCliArgs, setOfficeCliArgs] = useState("");
  const [officeCliRunning, setOfficeCliRunning] = useState(false);
  const [officeCliVerb, setOfficeCliVerb] = useState<
    | "get"
    | "query"
    | "validate"
    | "view"
    | "dump"
    | "raw"
    | "create"
    | "set"
    | "add"
    | "remove"
  >("view");
  const [officeCliOut, setOfficeCliOut] = useState<string | null>(null);
  const [officeCliErr, setOfficeCliErr] = useState<string | null>(null);
  const [officeCliSheetJson, setOfficeCliSheetJson] = useState<string | null>(
    null,
  );
  const [officeCliViewing, setOfficeCliViewing] = useState(false);

  async function openOfficeCliSheet(): Promise<void> {
    const file = officeCliFile.trim();
    if (!file) return;
    setOfficeCliViewing(true);
    setOfficeCliSheetJson(null);
    try {
      const res = await window.hermesAPI.officecliView({
        file,
        mode: "text",
        args: ["--json"],
      });
      setOfficeCliSheetJson(
        res.ok
          ? res.stdout
          : JSON.stringify({ success: false, error: res.error ?? "unknown" }),
      );
    } catch (e) {
      setOfficeCliSheetJson(
        JSON.stringify({
          success: false,
          error: e instanceof Error ? e.message : String(e),
        }),
      );
    } finally {
      setOfficeCliViewing(false);
    }
  }

  async function runOfficeCli(): Promise<void> {
    if (!officeCliFile.trim()) return;
    setOfficeCliRunning(true);
    setOfficeCliOut(null);
    setOfficeCliErr(null);
    try {
      const parsed = splitShellArgs(officeCliArgs);
      if (!parsed.ok) {
        setOfficeCliErr(parsed.error);
        return;
      }
      const args = parsed.args;
      const res =
        officeCliVerb === "view"
          ? await window.hermesAPI.officecliView({
              file: officeCliFile.trim(),
              mode: "text",
              args,
            })
          : await window.hermesAPI.officecliRun({
              verb: officeCliVerb,
              file: officeCliFile.trim(),
              args,
            });
      setOfficeCliOut(res.stdout?.trim() ? res.stdout : null);
      setOfficeCliErr(res.error ?? (res.stderr?.trim() ? res.stderr : null));
    } catch (e) {
      setOfficeCliErr(e instanceof Error ? e.message : String(e));
    } finally {
      setOfficeCliRunning(false);
    }
  }
  const [graphify, setGraphify] = useState<{
    installed: boolean;
    detectedCommand: string | null;
    version: string | null;
  } | null>(null);
  const [workspace, setWorkspace] = useState<{
    reachable: boolean;
    baseUrl: string;
    version: string | null;
    error: string | null;
    scannedAt: string;
  } | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [laya, setLaya] = useState<{
    installed: boolean;
    healthy: boolean;
    version: string | null;
    summary: string;
  } | null>(null);
  const [weknora, setWeknora] = useState<{
    reachable: boolean;
    baseUrl: string;
    kbCount: number | null;
    authNote: string | null;
    error: string | null;
  } | null>(null);
  // Helix Foundry — optional data-ontology sidecar. `null` means "not probed
  // yet", so the card shows a probing state instead of a false "not installed".
  const [foundry, setFoundry] = useState<{
    state: "running" | "stopped" | "no-docker";
    imagePinned: boolean;
    containers: number;
    dataAccess: string | null;
    ontologyCount: number | null;
    connectorKinds: string[];
  } | null>(null);
  const [openviking, setOpenviking] = useState<{
    reachable: boolean;
    baseUrl: string;
    sessionCount: number | null;
    authNote: string | null;
    error: string | null;
  } | null>(null);
  const [ovConfig, setOvConfig] = useState<{
    baseUrl: string;
    apiKeyConfigured: boolean;
  } | null>(null);
  const [ovUrl, setOvUrl] = useState("");
  const [ovKey, setOvKey] = useState("");
  const [ovBusy, setOvBusy] = useState<"save" | "probe" | "clear" | null>(null);
  const [ovMessage, setOvMessage] = useState<string | null>(null);
  const [ovError, setOvError] = useState<string | null>(null);

  const loadOpenviking = useCallback(async () => {
    try {
      const config = await window.hermesAPI.openvikingConfigRead();
      setOvConfig(config);
      setOvUrl(config.baseUrl);
    } catch {
      setOvConfig(null);
    }
    try {
      const probe = await window.hermesAPI.openvikingConfigProbe();
      setOpenviking({
        reachable: probe.reachable,
        baseUrl: probe.baseUrl,
        sessionCount: probe.sessionCount,
        authNote: probe.authNote,
        error: probe.error,
      });
    } catch {
      setOpenviking(null);
    }
  }, []);

  const saveOpenviking = async (): Promise<void> => {
    const trimmed = ovUrl.trim();
    // Accept an http(s) origin with an optional trailing slash (the server
    // normalizes it), matching saveOpenVikingPublicConfig's own validation.
    if (!/^https?:\/\/[^\s/]+\/?$/.test(trimmed)) {
      setOvError(
        t("tools.panels.openviking.configInvalidUrl", {
          defaultValue: "Enter a valid http(s) URL (origin only).",
        }),
      );
      return;
    }
    setOvBusy("save");
    setOvMessage(null);
    setOvError(null);
    try {
      const patch: { baseUrl: string; apiKey?: string } = { baseUrl: trimmed };
      if (ovKey.trim()) patch.apiKey = ovKey.trim();
      const result = await window.hermesAPI.openvikingConfigSave(patch);
      if (!result.ok) {
        setOvError(
          result.error ??
            t("tools.panels.openviking.configSaveError", {
              defaultValue: "Could not save the OpenViking connection.",
            }),
        );
        return;
      }
      if (result.config) {
        setOvConfig(result.config);
        setOvUrl(result.config.baseUrl);
      }
      setOvKey("");
      setOvMessage(
        t("tools.panels.openviking.configSaved", {
          defaultValue: "OpenViking connection saved.",
        }),
      );
      const probe = await window.hermesAPI.openvikingConfigProbe();
      setOpenviking({
        reachable: probe.reachable,
        baseUrl: probe.baseUrl,
        sessionCount: probe.sessionCount,
        authNote: probe.authNote,
        error: probe.error,
      });
    } catch (err) {
      setOvError(
        t("tools.panels.openviking.configSaveError", {
          defaultValue: "Could not save the OpenViking connection.",
        }) + ` (${String(err)})`,
      );
    } finally {
      setOvBusy(null);
    }
  };

  const probeOpenvikingConfigured = async (): Promise<void> => {
    setOvBusy("probe");
    setOvMessage(null);
    setOvError(null);
    try {
      const probe = await window.hermesAPI.openvikingConfigProbe(
        ovUrl.trim() || null,
        ovKey.trim() ? { apiKey: ovKey.trim() } : {},
      );
      setOpenviking({
        reachable: probe.reachable,
        baseUrl: probe.baseUrl,
        sessionCount: probe.sessionCount,
        authNote: probe.authNote,
        error: probe.error,
      });
    } catch (err) {
      setOvError(
        t("tools.panels.openviking.configProbeError", {
          defaultValue: "Could not probe OpenViking.",
        }) + ` (${String(err)})`,
      );
    } finally {
      setOvBusy(null);
    }
  };

  const clearOpenvikingKey = async (): Promise<void> => {
    setOvBusy("clear");
    setOvMessage(null);
    setOvError(null);
    try {
      const result = await window.hermesAPI.openvikingConfigSave({
        clearApiKey: true,
      });
      if (!result.ok) {
        setOvError(
          result.error ??
            t("tools.panels.openviking.configSaveError", {
              defaultValue: "Could not save the OpenViking connection.",
            }),
        );
        return;
      }
      if (result.config) setOvConfig(result.config);
      setOvKey("");
      setOvMessage(
        t("tools.panels.openviking.configCleared", {
          defaultValue: "OpenViking API key cleared.",
        }),
      );
    } catch (err) {
      setOvError(
        t("tools.panels.openviking.configSaveError", {
          defaultValue: "Could not save the OpenViking connection.",
        }) + ` (${String(err)})`,
      );
    } finally {
      setOvBusy(null);
    }
  };
  const [governance, setGovernance] = useState<{
    policies: Array<{ name: string; mode: string | null }>;
    scheduledTasks: Array<{ id: string | null; name: string }>;
    errors: string[];
  } | null>(null);

  const loadToolsets = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const list = await window.hermesAPI.getToolsets(profile);
      setToolsets(list);
    } catch {
      setToolsets([]);
    } finally {
      setLoading(false);
    }
  }, [profile]);

  const loadAgentReach = useCallback(async (): Promise<void> => {
    setAgentReachLoading(true);
    try {
      const status = await window.hermesAPI.agentReachProbe();
      setAgentReach(status);
    } catch {
      setAgentReach(null);
    } finally {
      setAgentReachLoading(false);
    }
  }, []);

  const loadWorkspace = useCallback(async (): Promise<void> => {
    setWorkspaceLoading(true);
    try {
      const result = await window.hermesAPI.workspaceProbe();
      setWorkspace({
        reachable: result.reachable,
        baseUrl: result.baseUrl,
        version:
          result.info && typeof result.info.version === "string"
            ? result.info.version
            : null,
        error: result.error,
        scannedAt: result.scannedAt,
      });
      try {
        const surfaces =
          await window.hermesAPI.workspaceGovernanceSurfaces(result.baseUrl);
        setGovernance({
          policies: surfaces.policies,
          scheduledTasks: surfaces.scheduledTasks.map((t) => ({
            id: t.id,
            name: t.name,
          })),
          errors: surfaces.errors,
        });
      } catch {
        setGovernance(null);
      }
    } catch {
      setWorkspace(null);
      setGovernance(null);
    } finally {
      setWorkspaceLoading(false);
    }
    try {
      const probe = await window.hermesAPI.layaProbe();
      setLaya({
        installed: probe.installed,
        healthy: probe.healthy,
        version: probe.version,
        summary: probe.summary,
      });
    } catch {
      setLaya(null);
    }
    try {
      const probe = await window.hermesAPI.weknoraProbe();
      setWeknora({
        reachable: probe.reachable,
        baseUrl: probe.baseUrl,
        kbCount: probe.kbCount,
        authNote: probe.authNote,
        error: probe.error,
      });
    } catch {
      setWeknora(null);
    }
    try {
      const probe = await window.hermesAPI.openvikingProbe();
      setOpenviking({
        reachable: probe.reachable,
        baseUrl: probe.baseUrl,
        sessionCount: probe.sessionCount,
        authNote: probe.authNote,
        error: probe.error,
      });
    } catch {
      setOpenviking(null);
    }
  }, []);

  useEffect(() => {
    loadToolsets();
    loadAgentReach();
    void loadWorkspace();
    void loadOpenviking();
    void window.hermesAPI
      .discoverLast30Days()
      .then((s) => setLast30days(s))
      .catch(() => setLast30days(null));
    void window.hermesAPI
      .gbrainProbe()
      .then((s) => setGbrain(s))
      .catch(() => setGbrain(null));
    void window.hermesAPI
      .discoverBrowserHarness()
      .then(async (disc) => {
        if (disc.installed) {
          try {
            const doc = await window.hermesAPI.browserHarnessDoctor();
            setBrowserHarness({
              installed: true,
              detectedCommand: disc.detectedCommand,
              doctorOk: doc.ok,
              doctorOutput: doc.output.slice(0, 300),
            });
          } catch {
            setBrowserHarness({
              installed: true,
              detectedCommand: disc.detectedCommand,
              doctorOk: null,
              doctorOutput: null,
            });
          }
        } else {
          setBrowserHarness({
            installed: false,
            detectedCommand: null,
            doctorOk: null,
            doctorOutput: null,
          });
        }
      })
      .catch(() => setBrowserHarness(null));
    void window.hermesAPI
      .discoverAgentClis()
      .then((disc) => {
        const oc = disc.items.find((i) => i.id === "officecli");
        setOfficecli(
          oc
            ? { installed: oc.installed, detectedCommand: oc.detectedCommand }
            : { installed: false, detectedCommand: null },
        );
      })
      .catch(() => setOfficecli(null));
    void window.hermesAPI
      .graphifyDiscover()
      .then(async (disc) => {
        if (disc.installed) {
          try {
            const ver = await window.hermesAPI.graphifyVersion();
            setGraphify({
              installed: true,
              detectedCommand: disc.detectedCommand,
              version: ver.version,
            });
          } catch {
            setGraphify({
              installed: true,
              detectedCommand: disc.detectedCommand,
              version: null,
            });
          }
        } else {
          setGraphify({
            installed: false,
            detectedCommand: null,
            version: null,
          });
        }
      })
      .catch(() => setGraphify(null));
    void window.hermesAPI
      .helixFoundryInspect()
      .then(async (found) => {
        // Ask the API for the ontology only when there is an API to ask:
        // inventory costs a token read and three HTTP calls, so it is not
        // worth paying when the stack is stopped.
        const inv =
          found.state === "running"
            ? await window.hermesAPI.helixFoundryInventory().catch(() => null)
            : null;
        const data = (inv?.data ?? null) as {
          dataAccess?: string;
          ontologyCount?: number | null;
          connectorKinds?: string[];
        } | null;
        setFoundry({
          state: found.state,
          imagePinned: found.imagePinned,
          containers: found.containers.length,
          dataAccess: data?.dataAccess ?? null,
          ontologyCount: data?.ontologyCount ?? null,
          connectorKinds: data?.connectorKinds ?? [],
        });
      })
      .catch(() => setFoundry(null));
  }, [loadToolsets, loadAgentReach, loadWorkspace]);

  async function handleToggle(
    key: string,
    currentEnabled: boolean,
  ): Promise<void> {
    // Optimistic update — rollback on IPC failure so the toggle
    // doesn't desync from the backend state.
    setToolsets((prev) =>
      prev.map((t) => (t.key === key ? { ...t, enabled: !currentEnabled } : t)),
    );
    try {
      await window.hermesAPI.setToolsetEnabled(key, !currentEnabled, profile);
    } catch {
      setToolsets((prev) =>
        prev.map((t) =>
          t.key === key ? { ...t, enabled: currentEnabled } : t,
        ),
      );
    }
  }

  if (loading) {
    return (
      <div className="tools-container">
        <div className="tools-loading">
          <div className="loading-spinner" />
        </div>
      </div>
    );
  }

  return (
    <div className="tools-container">
      <div className="tools-header">
        <h1 className="tools-title">{t("tools.title")}</h1>
        <p className="tools-subtitle">{t("tools.subtitle")}</p>
      </div>

      <div className="tools-grid">
        {toolsets.length === 0 ? (
          <div className="tools-empty">
            <p className="tools-empty-text">{t("tools.empty")}</p>
            <p className="tools-empty-hint">{t("tools.emptyHint")}</p>
          </div>
        ) : (
          toolsets.map((t) => (
            <div
              key={t.key}
              className={`tools-card ${t.enabled ? "tools-card-enabled" : "tools-card-disabled"}`}
              onClick={() => handleToggle(t.key, t.enabled)}
            >
              <div className="tools-card-top">
                <ToolIcon toolKey={t.key} />
                <label
                  className="tools-toggle"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={t.enabled}
                    onChange={() => handleToggle(t.key, t.enabled)}
                  />
                  <span className="tools-toggle-track" />
                </label>
              </div>
              <div className="tools-card-label">{t.label}</div>
              <div className="tools-card-description">{t.description}</div>
            </div>
          ))
        )}
      </div>

      {/* Helix Foundry — optional data-ontology sidecar. Read-only: the card
          reports what Docker says about our compose project and, when the API
          is reachable, what is actually in the ontology. Starting it is the
          operator's compose, not this process (ManagedApp rule 4). */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            {t("tools.panels.foundry.title", {
              defaultValue: "Helix Foundry (data ontology)",
            })}
          </h3>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.panels.foundry.subtitle", {
            defaultValue:
              "Optional. Connects your databases and documents into one ontology, traces every value back to its source row or quote, and answers questions with citations. Opt-in — it is never started for you and never reached from a chat turn.",
          })}
        </p>
        <div className="tools-agent-reach-status">
          {foundry === null ? (
            <span className="tools-agent-reach-subtitle">
              {t("tools.panels.foundry.probing", { defaultValue: "probing…" })}
            </span>
          ) : foundry.state === "running" && foundry.imagePinned ? (
            <>
              <span className="tools-agent-reach-installed">
                <CheckCircle size={14} />{" "}
                {t("tools.panels.foundry.running", {
                  defaultValue: "Running, image pinned",
                })}
                {` — ${foundry.containers} containers`}
              </span>
              {foundry.dataAccess === "ok" ? (
                <span className="tools-agent-reach-installed">
                  <CheckCircle size={14} />{" "}
                  {`${t("tools.panels.foundry.ontologies", {
                    defaultValue: "Ontologies",
                  })}: ${foundry.ontologyCount ?? 0}`}
                  {foundry.connectorKinds.length > 0 &&
                    ` — ${foundry.connectorKinds.length} ${t(
                      "tools.panels.foundry.connectors",
                      { defaultValue: "connectors available" },
                    )}`}
                </span>
              ) : foundry.dataAccess ? (
                <span className="tools-agent-reach-error">
                  <AlertIcon size={14} />{" "}
                  {`${t("tools.panels.foundry.dataBlocked", {
                    defaultValue: "Not readable",
                  })}: ${foundry.dataAccess}`}
                </span>
              ) : null}
            </>
          ) : foundry.state === "running" ? (
            <span className="tools-agent-reach-error">
              <AlertIcon size={14} />{" "}
              {t("tools.panels.foundry.unpinned", {
                defaultValue:
                  "Running on an image that is not the pinned one — verify before use",
              })}
            </span>
          ) : foundry.state === "no-docker" ? (
            <span className="tools-agent-reach-not-installed">
              <XCircle size={14} />{" "}
              {t("tools.panels.foundry.noDocker", {
                defaultValue: "Docker is not available",
              })}
            </span>
          ) : (
            <span className="tools-agent-reach-not-installed">
              <XCircle size={14} />{" "}
              {t("tools.panels.foundry.stopped", {
                defaultValue: "Not running",
              })}
            </span>
          )}
        </div>
      </div>

      {/* V2.10.66 — Agent-Reach internet capability status */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            {t("tools.agentReachTitle", {
              defaultValue: "Internet Capabilities (Agent-Reach)",
            })}
          </h3>
          <button
            className="btn btn-secondary tools-agent-reach-refresh"
            onClick={loadAgentReach}
            disabled={agentReachLoading}
          >
            <Refresh size={14} />
            {agentReachLoading
              ? t("tools.agentReachScanning", { defaultValue: "Scanning..." })
              : t("tools.agentReachRefresh", { defaultValue: "Refresh" })}
          </button>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.agentReachSubtitle", {
            defaultValue:
              "Agent-Reach gives your runtime agent internet access — Twitter, Reddit, YouTube, GitHub, RSS, web search, and more. Install it on the gateway machine with: python -m pip install --user git+https://github.com/Panniantong/Agent-Reach.git",
          })}
        </p>
        {agentReach?.installed ? (
          <div className="tools-agent-reach-status">
            <span className="tools-agent-reach-installed">
              <CheckCircle size={14} />{" "}
              {t("tools.agentReachInstalled", { defaultValue: "Installed" })}
              {agentReach.version && ` (v${agentReach.version})`}
            </span>
            {agentReach.channels.length > 0 && (
              <div className="tools-agent-reach-channels">
                {agentReach.channels.map((ch) => (
                  <div
                    key={ch.name}
                    className={`tools-agent-reach-channel tools-agent-reach-channel-${ch.status}`}
                  >
                    <span className="tools-agent-reach-channel-name">
                      {ch.name}
                    </span>
                    {ch.backend && (
                      <span className="tools-agent-reach-channel-backend">
                        {ch.backend}
                      </span>
                    )}
                    {ch.status === "ok" ? (
                      <CheckCircle
                        size={12}
                        className="tools-agent-reach-channel-ok"
                      />
                    ) : ch.status === "error" ? (
                      <XCircle
                        size={12}
                        className="tools-agent-reach-channel-err"
                      />
                    ) : (
                      <span className="tools-agent-reach-channel-pending">
                        —
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
            {agentReach.error && (
              <div className="tools-agent-reach-error">
                <AlertIcon size={12} /> {agentReach.error}
              </div>
            )}
          </div>
        ) : agentReach ? (
          <div className="tools-agent-reach-not-installed">
            {t("tools.agentReachNotInstalled", {
              defaultValue:
                "Agent-Reach is not installed. The runtime agent does not have internet capability tools.",
            })}
          </div>
        ) : null}
      </div>

      {/* Last30Days research engine status */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            {t("tools.last30DaysTitle")}
          </h3>
        </div>
        <p className="tools-agent-reach-subtitle">{t("tools.last30DaysSubtitle")}</p>
        {last30days?.found ? (
          <div className="tools-agent-reach-status">
            <span className="tools-agent-reach-installed">
              <CheckCircle size={14} /> Installed
              {last30days.version && ` (${last30days.version})`}
            </span>
            {last30days.scriptPath && (
              <p className="tools-agent-reach-subtitle">
                {t("tools.scriptLabel")} <code>{last30days.scriptPath}</code>
              </p>
            )}
            {last30days.cliOnPath && !last30days.scriptPath && (
              <p className="tools-agent-reach-subtitle">
                {t("tools.cliOnPath")}
              </p>
            )}
          </div>
        ) : last30days ? (
          <div className="tools-agent-reach-not-installed">
            {t("tools.last30DaysNotInstalled")}
          </div>
        ) : null}
      </div>

      {/* GBrain persistent memory status */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            {t("tools.panels.gbrain.title")}
          </h3>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.panels.gbrain.subtitle")}
        </p>
        {gbrain?.installed ? (
          <div className="tools-agent-reach-status">
            <span
              className={
                gbrain.healthy
                  ? "tools-agent-reach-installed"
                  : "tools-agent-reach-error"
              }
            >
              {gbrain.healthy ? (
                <CheckCircle size={14} />
              ) : (
                <XCircle size={14} />
              )}
              {gbrain.healthy
                ? t("tools.panels.gbrain.healthy")
                : t("tools.panels.gbrain.unhealthy")}
              {gbrain.version && ` (${gbrain.version})`}
            </span>
            <p className="tools-agent-reach-subtitle">{gbrain.summary}</p>
          </div>
        ) : gbrain ? (
          <div
            className="tools-agent-reach-not-installed"
            dangerouslySetInnerHTML={{
              __html: t("tools.panels.gbrain.notInstalled"),
            }}
          />
        ) : null}
      </div>

      {/* cubecloud-agent (AI Workspace) — contract row A console card */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            {t("tools.aiWorkspaceTitle")}
          </h3>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              className="btn btn-secondary tools-agent-reach-refresh"
              onClick={loadWorkspace}
              disabled={workspaceLoading}
            >
              <Refresh size={14} />
              {workspaceLoading
                ? t("tools.workspace.probing", { defaultValue: "Probing..." })
                : t("tools.agentReachRefresh", { defaultValue: "Refresh" })}
            </button>
          </div>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.workspace.subtitle", {
            defaultValue:
              "The AI Workspace front interface. The Agentic OS console attaches, supervises, and governs it; chat and files stay in the workspace.",
          })}
        </p>
        {workspace?.reachable ? (
          <div className="tools-agent-reach-status">
            <span className="tools-agent-reach-installed">
              <CheckCircle size={14} />{" "}
              {t("tools.workspace.reachable", { defaultValue: "Reachable" })}
              {workspace.version ? ` (v${workspace.version})` : ""}
            </span>
            <p className="tools-agent-reach-subtitle">
              {t("tools.workspace.attachedAt", { defaultValue: "Attached at" })}{" "}
              <code>{workspace.baseUrl}</code>
            </p>
          </div>
        ) : workspace ? (
          <div className="tools-agent-reach-not-installed">
            {t("tools.workspace.unreachable", {
              defaultValue: "AI Workspace not reachable on",
            })}{" "}
            <code>{workspace.baseUrl}</code>
            {workspace.error ? ` — ${workspace.error}` : ""}
          </div>
        ) : null}
      </div>

      {/* Wigolo local-first web intelligence */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">Laya (decision engine)</h3>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.panels.laya.subtitle", {
            defaultValue:
              "Local System-1 decision engine — typed choice/score/noul decisions with confidence and abstention, exposed to the console via MCP.",
          })}
        </p>
        <div className="tools-agent-reach-status">
          {laya ? (
            <span
              className={
                laya.installed && laya.healthy
                  ? "tools-agent-reach-installed"
                  : "tools-agent-reach-not-installed"
              }
            >
              {laya.installed && laya.healthy ? (
                <>
                  <CheckCircle size={14} />{" "}
                  {t("tools.panels.laya.ready", { defaultValue: "Ready" })}
                  {laya.version ? ` (v${laya.version})` : ""}
                </>
              ) : laya.installed ? (
                t("tools.panels.laya.broken", {
                  defaultValue: "Installed but version probe failed",
                })
              ) : (
                laya.summary
              )}
            </span>
          ) : null}
        </div>
      </div>

      {/* WeKnora RAG knowledge platform (optional tool surface, row R6) */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">WeKnora (knowledge / RAG)</h3>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.panels.weknora.subtitle", {
            defaultValue:
              "Optional enterprise RAG knowledge platform. Retrieval-only on the console side; your WeKnora server owns its data.",
          })}
        </p>
        <div className="tools-agent-reach-status">
          {weknora ? (
            weknora.reachable ? (
              <span className="tools-agent-reach-installed">
                <CheckCircle size={14} />{" "}
                {t("tools.panels.weknora.reachable", {
                  defaultValue: "Reachable",
                })}
                {weknora.kbCount !== null ? ` — ${weknora.kbCount} KB` : ""}
                {weknora.authNote ? ` — ${weknora.authNote}` : ""}
              </span>
            ) : (
              <span className="tools-agent-reach-not-installed">
                {t("tools.panels.weknora.unreachable", {
                  defaultValue: "Not reachable",
                })}
                {weknora.error ? ` — ${weknora.error}` : ""}
              </span>
            )
          ) : null}
        </div>
      </div>

      {/* Governance relay (row G) — the workspace's policy/schedule surfaces, read-only view }*/}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            {t("tools.panels.governance.title", {
              defaultValue: "Workspace governance",
            })}
          </h3>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.panels.governance.subtitle", {
            defaultValue:
              "Policy registry, scheduled tasks, and sharing from the AI Workspace — the console's governance view. Approval verdicts are delivered by you, to the workspace's resolve endpoint.",
          })}
        </p>
        <div className="tools-agent-reach-status">
          {governance ? (
            governance.errors.length > 0 &&
            governance.policies.length === 0 &&
            governance.scheduledTasks.length === 0 ? (
              <span className="tools-agent-reach-not-installed">
                {t("tools.panels.governance.unavailable", {
                  defaultValue: "Governance surfaces not reachable",
                })}
                {governance.errors[0] ? ` — ${governance.errors[0]}` : ""}
              </span>
            ) : (
              <span className="tools-agent-reach-installed">
                <CheckCircle size={14} />{" "}
                {t("tools.panels.governance.visible", {
                  defaultValue: "Visible",
                })}
                {governance.policies.length > 0
                  ? ` — ${governance.policies.length} policies`
                  : ""}
                {governance.scheduledTasks.length > 0
                  ? ` — ${governance.scheduledTasks.length} scheduled`
                  : ""}
              </span>
            )
          ) : null}
        </div>
      </div>

      {/* Wigolo local-first web intelligence */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            OpenViking (context database)
          </h3>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.panels.openviking.subtitle", {
            defaultValue:
              "Optional agent context database — resources, memories, and skills in one browsable viking:// filesystem (interop-only; AGPL core).",
          })}
        </p>
        <div className="tools-agent-reach-status">
          {openviking ? (
            openviking.reachable ? (
              <span className="tools-agent-reach-installed">
                <CheckCircle size={14} />{" "}
                {t("tools.panels.openviking.reachable", {
                  defaultValue: "Reachable",
                })}
                {openviking.sessionCount !== null
                  ? ` — ${openviking.sessionCount} sessions`
                  : ""}
                {openviking.authNote ? ` — ${openviking.authNote}` : ""}
              </span>
            ) : (
              <span className="tools-agent-reach-not-installed">
                {t("tools.panels.openviking.unreachable", {
                  defaultValue: "Not reachable",
                })}
                {openviking.error ? ` — ${openviking.error}` : ""}
              </span>
            )
          ) : null}
        </div>
        <div className="tools-agent-reach-config">
          <h4 className="tools-agent-reach-config-title">
            {t("tools.panels.openviking.configTitle", {
              defaultValue: "OpenViking connection",
            })}
          </h4>
          <TextInput
            label={t("tools.panels.openviking.configUrl", {
              defaultValue: "OpenViking URL",
            })}
            value={ovUrl}
            onChange={(value) => setOvUrl(value)}
            placeholder="http://127.0.0.1:1933"
            isDisabled={ovBusy !== null}
          />
          <TextInput
            label={t("tools.panels.openviking.configKey", {
              defaultValue: "User API key",
            })}
            type="password"
            autoComplete="off"
            value={ovKey}
            onChange={(value) => setOvKey(value)}
            placeholder={
              ovConfig?.apiKeyConfigured
                ? t("tools.panels.openviking.configKeySet", {
                    defaultValue: "API key saved — leave blank to keep it",
                  })
                : ""
            }
            description={t("tools.panels.openviking.configKeyHint", {
              defaultValue:
                "Saved in the local desktop config. The key is never shown again.",
            })}
            isDisabled={ovBusy !== null}
          />
          <div className="tools-agent-reach-config-actions">
            <Button
              variant="primary"
              size="sm"
              label={
                ovBusy === "save"
                  ? t("common.saving", { defaultValue: "Saving…" })
                  : t("tools.panels.openviking.configSave", {
                      defaultValue: "Save",
                    })
              }
              isDisabled={ovBusy !== null}
              onClick={() => void saveOpenviking()}
            />
            <Button
              variant="secondary"
              size="sm"
              label={t("tools.panels.openviking.configProbe", {
                defaultValue: "Test connection",
              })}
              isDisabled={ovBusy !== null}
              onClick={() => void probeOpenvikingConfigured()}
            />
            {ovConfig?.apiKeyConfigured ? (
              <Button
                variant="secondary"
                size="sm"
                label={t("tools.panels.openviking.configClearKey", {
                  defaultValue: "Clear key",
                })}
                isDisabled={ovBusy !== null}
                onClick={() => void clearOpenvikingKey()}
              />
            ) : null}
          </div>
          {ovMessage ? (
            <p className="tools-agent-reach-config-hint" role="status">
              {ovMessage}
            </p>
          ) : null}
          {ovError ? (
            <p className="tools-agent-reach-error" role="alert">
              {ovError}
            </p>
          ) : null}
        </div>
      </div>

      {/* Wigolo local-first web intelligence */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            {t("tools.panels.wigolo.title")}
          </h3>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.panels.wigolo.subtitle")}
        </p>
        <div className="tools-agent-reach-status">
          <span className="tools-agent-reach-subtitle">
            {t("tools.panels.wigolo.hint")}
          </span>
        </div>
      </div>

      {/* Watch-Skill video intelligence */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            {t("tools.panels.watchSkill.title")}
          </h3>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.panels.watchSkill.subtitle")}
        </p>
        <div className="tools-agent-reach-status">
          <span
            className="tools-agent-reach-subtitle"
            dangerouslySetInnerHTML={{
              __html: t("tools.panels.watchSkill.hint"),
            }}
          />
        </div>
      </div>

      {/* Browser Harness + Browser Use */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            {t("tools.panels.browserHarness.title")}
          </h3>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.panels.browserHarness.subtitle")}
        </p>
        {browserHarness?.installed ? (
          <div className="tools-agent-reach-status">
            <span
              className={
                browserHarness.doctorOk === false
                  ? "tools-agent-reach-error"
                  : "tools-agent-reach-installed"
              }
            >
              {browserHarness.doctorOk === false ? (
                <XCircle size={14} />
              ) : (
                <CheckCircle size={14} />
              )}
              {t("tools.panels.browserHarness.installed")}
              {browserHarness.detectedCommand &&
                ` (${browserHarness.detectedCommand})`}
              {browserHarness.doctorOk === false
                ? t("tools.panels.browserHarness.doctorIssues")
                : browserHarness.doctorOk === true
                  ? t("tools.panels.browserHarness.doctorOk")
                  : t("tools.panels.browserHarness.doctorNotRun")}
            </span>
            {browserHarness.doctorOutput && (
              <p className="tools-agent-reach-subtitle">
                <code>{browserHarness.doctorOutput}</code>
              </p>
            )}
            <p
              className="tools-agent-reach-subtitle"
              dangerouslySetInnerHTML={{
                __html: t("tools.panels.browserHarness.hint"),
              }}
            />
          </div>
        ) : browserHarness ? (
          <div
            className="tools-agent-reach-not-installed"
            dangerouslySetInnerHTML={{
              __html: t("tools.panels.browserHarness.notInstalled"),
            }}
          />
        ) : null}
      </div>

      {/* OfficeCLI — Office document creation/editing */}
      <div className="tools-section-divider" />
      <VStack gap={2} className="tools-agent-reach">
        <h3 className="tools-agent-reach-title">
          {t("tools.panels.officecli.title")}
        </h3>
        <Text type="supporting" color="secondary">
          {t("tools.panels.officecli.subtitle")}
        </Text>
        {officecli?.installed ? (
          <VStack gap={1}>
            <HStack gap={1} align="center">
              <CheckCircle size={14} />
              <Text type="body" weight="medium">
                {t("tools.panels.officecli.installed")}
                {officecli.detectedCommand && ` (${officecli.detectedCommand})`}
              </Text>
            </HStack>
            <span
              className="tools-agent-reach-subtitle"
              dangerouslySetInnerHTML={{
                __html: t("tools.panels.officecli.hint"),
              }}
            />
          </VStack>
        ) : officecli ? (
          <Banner
            status="warning"
            title={t("tools.panels.officecli.title")}
            description={
              <span
                dangerouslySetInnerHTML={{
                  __html: t("tools.panels.officecli.notInstalled"),
                }}
              />
            }
          />
        ) : null}
        {officecli?.installed ? (
          <VStack gap={2}>
            <TextInput
              id="officecli-file"
              label={t("tools.panels.officecli.run.fileLabel")}
              value={officeCliFile}
              onChange={(value) => setOfficeCliFile(value)}
              placeholder={t("tools.panels.officecli.run.filePlaceholder")}
              width="100%"
            />
            <HStack gap={2} align="center" wrap="wrap">
              <Selector
                label={t("tools.panels.officecli.run.verbLabel")}
                isLabelHidden
                value={officeCliVerb}
                onChange={(value) =>
                  setOfficeCliVerb(value as typeof officeCliVerb)
                }
                options={[
                  "view",
                  "get",
                  "query",
                  "validate",
                  "dump",
                  "raw",
                  "create",
                  "set",
                  "add",
                  "remove",
                ]}
                size="sm"
                width="auto"
              />
              <TextInput
                label={t("tools.panels.officecli.run.argsLabel")}
                isLabelHidden
                value={officeCliArgs}
                onChange={(value) => setOfficeCliArgs(value)}
                placeholder={t("tools.panels.officecli.run.argsPlaceholder")}
                size="sm"
                width="100%"
              />
              <Button
                label={
                  officeCliRunning
                    ? t("tools.panels.officecli.run.running")
                    : t("tools.panels.officecli.run.submit")
                }
                onClick={() => void runOfficeCli()}
                isDisabled={officeCliRunning || !officeCliFile.trim()}
                isLoading={officeCliRunning}
                variant="primary"
                size="sm"
              />
            </HStack>
            <Text type="supporting" color="secondary">
              {t("tools.panels.officecli.run.emptyHint")}
            </Text>
            {officeCliErr ? (
              <Banner
                status="error"
                title={t("tools.panels.officecli.run.title")}
                description={officeCliErr}
              />
            ) : null}
            {officeCliOut ? (
              <pre className="officecli-output">{officeCliOut}</pre>
            ) : null}
            <HStack gap={2} align="center" wrap="wrap">
              <Button
                label={
                  officeCliViewing
                    ? t("tools.panels.officecli.view.loading")
                    : t("tools.panels.officecli.view.button")
                }
                onClick={() => void openOfficeCliSheet()}
                isDisabled={officeCliViewing || !officeCliFile.trim()}
                isLoading={officeCliViewing}
                variant="secondary"
                size="sm"
              />
              {officeCliSheetJson ? (
                <div className="officecli-viewer-wrap">
                  <Suspense
                    fallback={
                      <div className="officecli-viewer-loading">
                        {t("tools.panels.officecli.view.loadingUniver")}
                      </div>
                    }
                  >
                    <OfficeCliSheetView
                      json={officeCliSheetJson}
                      loading={officeCliViewing}
                    />
                  </Suspense>
                </div>
              ) : null}
            </HStack>
          </VStack>
        ) : null}
      </VStack>

      {/* Graphify — concept knowledge graph */}
      <div className="tools-section-divider" />
      <div className="tools-agent-reach">
        <div className="tools-agent-reach-header">
          <h3 className="tools-agent-reach-title">
            {t("tools.panels.graphify.title")}
          </h3>
        </div>
        <p className="tools-agent-reach-subtitle">
          {t("tools.panels.graphify.subtitle")}
        </p>
        {graphify?.installed ? (
          <div className="tools-agent-reach-status">
            <span className="tools-agent-reach-installed">
              <CheckCircle size={14} /> {t("tools.panels.graphify.installed")}
              {graphify.detectedCommand && ` (${graphify.detectedCommand})`}
              {graphify.version && ` v${graphify.version}`}
            </span>
            <p
              className="tools-agent-reach-subtitle"
              dangerouslySetInnerHTML={{
                __html: t("tools.panels.graphify.hint"),
              }}
            />
          </div>
        ) : graphify ? (
          <div
            className="tools-agent-reach-not-installed"
            dangerouslySetInnerHTML={{
              __html: t("tools.panels.graphify.notInstalled"),
            }}
          />
        ) : null}
      </div>

      <ManagedAppsPanel />
    </div>
  );
}

export default Tools;

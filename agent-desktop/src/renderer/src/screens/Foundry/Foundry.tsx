// Helix Foundry surface — the data-ontology platform (helixdb/foundry).
//
// Wire shape (matches src/main/helix-foundry.ts, the kernel handlers in
// console-backend/generic-bridge.ts, and src/preload/index.d.ts):
//   - foundryWorkspaces     → GET /v1/whoami
//   - foundryOntologies     → GET /v1/workspaces/{id}/foundry/ontologies
//   - foundryConnectorKinds → GET /v1/workspaces/{id}/foundry/connector-kinds
//
// Inventory calls are read-only and the site token never leaves the main
// process, so this screen cannot leak a credential. Lifecycle controls are
// limited to the operator-owned standalone compose project and always re-probe
// after an action. Connector creation and sync generation are deliberately
// absent: they need a separate acknowledged write path.
//
// Why a panel and not the Tools card: CodeGraph, EverOS and Headroom each have
// a dedicated view because their work (search a graph, curate memory, compress
// context) does not fit in a status line. Foundry is the same shape — a card can
// say "running" but cannot show a workspace, its ontologies or what it can
// ingest. See docs/plans/...-plan.md §4.9.

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";
import {
  Refresh,
  Database,
  Alert as AlertIcon,
  Check,
  ExternalLink,
  Play,
  Stop,
} from "../../assets/icons";

type Workspace = { workspaceId: string; role: string };

export interface FoundryOntologySummary {
  id: string;
  name: string;
  goal: string;
  version: string | null;
}

function summarizeOntology(raw: unknown, index: number): FoundryOntologySummary {
  if (!raw || typeof raw !== "object") {
    return {
      id: `ontology-${index}`,
      name: String(raw ?? `Ontology ${index + 1}`),
      goal: "",
      version: null,
    };
  }
  const record = raw as Record<string, unknown>;
  const readString = (...keys: string[]): string => {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return value.trim();
      if (typeof value === "number") return String(value);
    }
    return "";
  };
  const id =
    readString("id", "ontologyId", "ontology_id") || `ontology-${index}`;
  const name =
    readString("name", "title", "displayName", "slug") || `Ontology ${index + 1}`;
  const goal = readString("goal", "description", "summary");
  const version =
    readString("version", "currentVersion", "current_version", "versionId") ||
    null;
  return { id, name, goal, version };
}

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "unavailable"; reason: string }
  | { kind: "ready"; owner: string; workspaces: Workspace[] };

type Discovery = Awaited<
  ReturnType<Window["hermesAPI"]["helixFoundryInspect"]>
>;

type Inventory = Awaited<
  ReturnType<Window["hermesAPI"]["helixFoundryInventory"]>
>;
type ActionResult = Awaited<
  ReturnType<Window["hermesAPI"]["helixFoundryStart"]>
>;
type BusyAction = "start" | "stop" | "open" | null;

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function Foundry(): React.JSX.Element {
  const { t } = useI18n();
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [discoveryLoading, setDiscoveryLoading] = useState(true);
  const [state, setState] = useState<State>({ kind: "idle" });
  const [selected, setSelected] = useState<string | null>(null);
  const [ontologies, setOntologies] = useState<FoundryOntologySummary[] | null>(
    null,
  );
  const [kinds, setKinds] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [inventoryVersion, setInventoryVersion] = useState(0);
  const [busy, setBusy] = useState<BusyAction>(null);

  const loadWorkspaces = useCallback(async (): Promise<void> => {
    setState({ kind: "loading" });
    setError(null);
    try {
      const res = await window.hermesAPI.foundryWorkspaces();
      if (!res.ok) {
        setState({ kind: "unavailable", reason: res.error });
        return;
      }
      setState({ kind: "ready", owner: res.owner, workspaces: res.workspaces });
      setSelected((prev) =>
        prev &&
        res.workspaces.some((workspace) => workspace.workspaceId === prev)
          ? prev
          : (res.workspaces[0]?.workspaceId ?? null),
      );
      setInventoryVersion((version) => version + 1);
    } catch (err) {
      setState({
        kind: "unavailable",
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }, []);

  const loadDiscovery = useCallback(async (): Promise<void> => {
    setDiscoveryLoading(true);
    setDiscoveryError(null);
    try {
      const next = (await window.hermesAPI.helixFoundryInspect()) as Discovery;
      setDiscovery(next);

      if (next.state !== "running" || next.deployment === "conflict") {
        setInventory(null);
        setState({ kind: "idle" });
        setSelected(null);
        setOntologies(null);
        setKinds(null);
        return;
      }

      await loadWorkspaces();
      try {
        setInventory(await window.hermesAPI.helixFoundryInventory());
      } catch (err) {
        setInventory(null);
        setError(
          t("foundry.inventoryLoadError", { detail: errorDetail(err) }),
        );
      }
    } catch (err) {
      setDiscoveryError(
        t("foundry.inspectError", { detail: errorDetail(err) }),
      );
    } finally {
      setDiscoveryLoading(false);
    }
  }, [loadWorkspaces, t]);

  useEffect(() => {
    void loadDiscovery();
  }, [loadDiscovery]);

  useEffect(() => {
    if (!selected || state.kind !== "ready") {
      setOntologies(null);
      setKinds(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const [onto, kind] = await Promise.all([
        window.hermesAPI.foundryOntologies(selected).catch(() => null),
        window.hermesAPI.foundryConnectorKinds(selected).catch(() => null),
      ]);
      if (cancelled) return;
      setOntologies(
        onto && onto.ok
          ? onto.ontologies.map((row, index) => summarizeOntology(row, index))
          : [],
      );
      setKinds(kind && kind.ok ? kind.kinds : []);
      if (onto && !onto.ok) setError(onto.error);
    })();
    return () => {
      cancelled = true;
    };
  }, [inventoryVersion, selected, state.kind]);

  const runLifecycle = useCallback(
    async (
      name: Exclude<BusyAction, "open" | null>,
      action: () => Promise<ActionResult>,
    ): Promise<void> => {
      setBusy(name);
      setActionError(null);
      try {
        const result = await action();
        setActionError(
          result.ok
            ? null
            : result.desktopOnly
              ? (result.detail ??
                t("foundry.lifecycleDesktopOnly"))
              : (result.error ?? result.detail),
        );
      } catch (err) {
        setActionError(
          t(
            name === "start"
              ? "foundry.startError"
              : "foundry.stopError",
            { detail: errorDetail(err) },
          ),
        );
      } finally {
        await loadDiscovery();
        setBusy(null);
      }
    },
    [loadDiscovery, t],
  );

  const openSite = useCallback(async (): Promise<void> => {
    if (!discovery?.canOpen || !discovery.siteUrl) return;
    setBusy("open");
    setActionError(null);
    try {
      await window.hermesAPI.openExternal(discovery.siteUrl);
    } catch (err) {
      setActionError(
        t("foundry.openError", { detail: errorDetail(err) }),
      );
    } finally {
      setBusy(null);
    }
  }, [discovery, t]);

  const canManageStandalone =
    (discovery?.deployment === "standalone" ||
      discovery?.deployment === "none") &&
    discovery.state !== "no-docker";
  const canStart = canManageStandalone && Boolean(discovery?.canStart);
  const canStop = canManageStandalone && Boolean(discovery?.canStop);
  const canOpen = Boolean(discovery?.canOpen) && Boolean(discovery?.siteUrl);
  const showInventory =
    discovery?.state === "running" && discovery.deployment !== "conflict";
  const status =
    discovery?.deployment === "conflict"
      ? t("foundry.statusConflict")
      : discovery?.state === "no-docker"
        ? t("foundry.statusNoDocker")
        : discovery?.state === "running"
          ? t("foundry.statusRunning")
          : t("foundry.statusStopped");
  const deployment =
    discovery?.deployment === "standalone"
      ? t("foundry.deploymentStandalone")
      : discovery?.deployment === "joined"
        ? t("foundry.deploymentJoined")
        : discovery?.deployment === "conflict"
          ? t("foundry.statusConflict")
          : t("foundry.deploymentNone");
  const pinStatus =
    discovery?.state === "running" && discovery.deployment !== "conflict"
      ? discovery.imagePinned
        ? t("foundry.pinPinned")
        : t("foundry.pinNotPinned")
      : t("foundry.pinUnverified");

  return (
    <div className="foundry-root mcp-container">
      <header className="foundry-header mcp-header">
        <div className="mcp-header-text">
          <h1 className="foundry-title mcp-title">{t("foundry.title")}</h1>
          <p className="foundry-subtitle mcp-subtitle">
            {t("foundry.summary")}
          </p>
        </div>
        <div className="mcp-header-actions">
          {canStart && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() =>
                void runLifecycle("start", () =>
                  window.hermesAPI.helixFoundryStart(),
                )
              }
              disabled={busy !== null || discoveryLoading}
            >
              <Play size={14} aria-hidden="true" />
              {busy === "start"
                ? t("foundry.starting")
                : t("foundry.start")}
            </button>
          )}
          {canStop && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                void runLifecycle("stop", () =>
                  window.hermesAPI.helixFoundryStop(),
                )
              }
              disabled={busy !== null || discoveryLoading}
            >
              <Stop size={14} aria-hidden="true" />
              {busy === "stop"
                ? t("foundry.stopping")
                : t("foundry.stop")}
            </button>
          )}
          {canOpen && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void openSite()}
              disabled={busy !== null || discoveryLoading}
            >
              <ExternalLink size={14} aria-hidden="true" />
              {busy === "open"
                ? t("foundry.opening")
                : t("foundry.open")}
            </button>
          )}
          <button
            type="button"
            className="foundry-refresh btn btn-ghost btn-sm"
            onClick={() => void loadDiscovery()}
            aria-label={t("foundry.refresh")}
            disabled={busy !== null || discoveryLoading}
          >
            <Refresh size={16} />
            {discoveryLoading
              ? t("foundry.refreshing")
              : t("foundry.refresh")}
          </button>
        </div>
      </header>

      {actionError && (
        <div className="mcp-error" role="alert">
          {actionError}
        </div>
      )}
      {discoveryError && (
        <div className="mcp-error" role="alert">
          {discoveryError}
        </div>
      )}

      {discoveryLoading && !discovery && (
        <div className="foundry-panel mcp-add">
          <span className="skeleton skeleton-md" />
          <span className="skeleton skeleton-sm" />
        </div>
      )}

      {discovery && (
        <section
          className="foundry-panel mcp-add"
          aria-labelledby="foundry-status-title"
        >
          <div className="mcp-header">
            <h2
              className="foundry-section-title mcp-add-title"
              id="foundry-status-title"
            >
              {t("foundry.deployment")}
            </h2>
            <div className="mcp-header-actions">
              <span className="mcp-badge" role="status">
                {status}
              </span>
              {discovery.deployment === "joined" && (
                <span className="mcp-badge">
                  {t("foundry.attachOnly")}
                </span>
              )}
            </div>
          </div>

          <div className="mcp-list">
            <div className="mcp-row">
              <span className="mcp-row-label">
                {t("foundry.deployment")}
              </span>
              <code className="mcp-row-detail">{deployment}</code>
            </div>
            <div className="mcp-row">
              <span className="mcp-row-label">
                {t("foundry.project")}
              </span>
              <code className="mcp-row-detail">
                {discovery.project ||
                  t("foundry.notDetected")}
              </code>
            </div>
            <div className="mcp-row">
              <span className="mcp-row-label">
                {t("foundry.siteEndpoint")}
              </span>
              <code className="mcp-row-detail">
                {discovery.siteUrl ||
                  t("foundry.unavailableValue")}
              </code>
            </div>
            <div className="mcp-row">
              <span className="mcp-row-label">
                {t("foundry.apiEndpoint")}
              </span>
              <code className="mcp-row-detail">
                {discovery.apiUrl ||
                  t("foundry.unavailableValue")}
              </code>
            </div>
            <div className="mcp-row">
              <span className="mcp-row-label">
                {t("foundry.pinStatus")}
              </span>
              <code className="mcp-row-detail">{pinStatus}</code>
            </div>
          </div>
          <p className="foundry-reason mcp-add-hint">{discovery.detail}</p>
          {inventory && (
            <p
              className={`mcp-probe-result ${inventory.ok ? "ok" : "fail"}`}
              role="status"
            >
              {inventory.ok ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <AlertIcon size={14} aria-hidden="true" />
              )}
              {inventory.data?.dataAccess
                ? t("foundry.inventoryStatus", {
                    status: inventory.data.dataAccess,
                  })
                : (inventory.error ??
                  t("foundry.inventoryUnavailable"))}
            </p>
          )}
        </section>
      )}

      {showInventory && state.kind === "loading" && (
        <div className="foundry-panel mcp-add">
          <span className="skeleton skeleton-md" />
          <span className="skeleton skeleton-sm" />
        </div>
      )}

      {showInventory && state.kind === "unavailable" && (
        <div className="foundry-panel foundry-unavailable mcp-add">
          <AlertIcon size={16} />
          <div>
            <strong>{t("foundry.unavailable")}</strong>
            <p className="foundry-reason">{state.reason}</p>
          </div>
        </div>
      )}

      {showInventory && state.kind === "ready" && (
        <>
          <section className="foundry-panel mcp-add">
            <h2 className="foundry-section-title mcp-add-title">
              {t("foundry.workspaces")}
            </h2>
            <p className="foundry-owner mcp-probe-result ok">
              <Check size={14} />
              {t("foundry.owner")} {state.owner || t("foundry.unknownOwner")}
            </p>
            {state.workspaces.length === 0 ? (
              <p className="foundry-empty mcp-empty">
                {t("foundry.noWorkspaces")}
              </p>
            ) : (
              <div className="foundry-workspace-list mcp-list">
                {state.workspaces.map((w) => (
                  <button
                    key={w.workspaceId}
                    type="button"
                    className={`foundry-workspace mcp-row ${selected === w.workspaceId ? "active" : ""}`}
                    onClick={() => setSelected(w.workspaceId)}
                    aria-pressed={selected === w.workspaceId}
                  >
                    <span className="foundry-workspace-id mcp-row-label">
                      {w.workspaceId}
                    </span>
                    <span className="foundry-workspace-role mcp-transport">
                      {w.role}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="foundry-panel mcp-add">
            <h2 className="foundry-section-title mcp-add-title">
              {t("foundry.ontologies")}
            </h2>
            {ontologies === null ? (
              <span className="skeleton skeleton-sm" />
            ) : ontologies.length === 0 ? (
              <p className="foundry-empty mcp-empty">
                {t("foundry.noOntologies")}
              </p>
            ) : (
              <ul className="foundry-list mcp-list">
                {ontologies.map((ontology) => (
                  <li key={ontology.id} className="foundry-list-item mcp-row">
                    <Database size={14} />
                    <span className="mcp-row-detail">
                      <span className="foundry-ontology-name">
                        {ontology.name}
                      </span>
                      {ontology.version ? (
                        <span className="foundry-ontology-version">
                          {" "}
                          · v{ontology.version}
                        </span>
                      ) : null}
                      {ontology.goal ? (
                        <span className="foundry-ontology-goal">
                          {" "}
                          — {ontology.goal}
                        </span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="foundry-panel mcp-add">
            <h2 className="foundry-section-title mcp-add-title">
              {t("foundry.connectors")}
            </h2>
            {kinds === null ? (
              <span className="skeleton skeleton-sm" />
            ) : kinds.length === 0 ? (
              <p className="foundry-empty mcp-empty">{t("foundry.noKinds")}</p>
            ) : (
              <ul className="foundry-kind-list mcp-list">
                {kinds.map((k) => (
                  <li key={k} className="foundry-kind mcp-row">
                    <span className="mcp-transport">{k}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {error && <p className="foundry-error">{error}</p>}
        </>
      )}
    </div>
  );
}

// Helix Foundry surface — the data-ontology platform (helixdb/foundry).
//
// Wire shape (matches src/main/helix-foundry.ts, the kernel handlers in
// console-backend/generic-bridge.ts, and src/preload/index.d.ts):
//   - foundryWorkspaces     → GET /v1/whoami
//   - foundryOntologies     → GET /v1/workspaces/{id}/foundry/ontologies
//   - foundryConnectorKinds → GET /v1/workspaces/{id}/foundry/connector-kinds
//
// Every call is read-only and the site token never leaves the main process, so
// this screen cannot leak a credential. Connector creation and sync generation
// are mutations and deliberately absent: they need an acknowledged write path,
// not a GET.
//
// Why a panel and not the Tools card: CodeGraph, EverOS and Headroom each have
// a dedicated view because their work (search a graph, curate memory, compress
// context) does not fit in a status line. Foundry is the same shape — a card can
// say "running" but cannot show a workspace, its ontologies or what it can
// ingest. See docs/plans/...-plan.md §4.9.

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../../components/useI18n";
import { Refresh, Database, Alert as AlertIcon, Check } from "../../assets/icons";

type Workspace = { workspaceId: string; role: string };

type State =
  | { kind: "loading" }
  | { kind: "unavailable"; reason: string }
  | { kind: "ready"; owner: string; workspaces: Workspace[] };

export default function Foundry(): React.JSX.Element {
  const { t } = useI18n();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [selected, setSelected] = useState<string | null>(null);
  const [ontologies, setOntologies] = useState<unknown[] | null>(null);
  const [kinds, setKinds] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      setSelected((prev) => prev ?? res.workspaces[0]?.workspaceId ?? null);
    } catch (err) {
      setState({
        kind: "unavailable",
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }, []);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  // Load the two detail lists whenever the selected workspace changes. Kept
  // separate from the workspace fetch so a failed detail read does not blank
  // the whole screen.
  useEffect(() => {
    if (!selected) {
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
      setOntologies(onto && onto.ok ? onto.ontologies : []);
      setKinds(kind && kind.ok ? kind.kinds : []);
      if (onto && !onto.ok) setError(onto.error);
    })();
    return () => {
      cancelled = true;
    };
  }, [selected]);

  return (
    <div className="foundry-root">
      <header className="foundry-header">
        <div>
          <h1 className="foundry-title">{t("foundry.title")}</h1>
          <p className="foundry-subtitle">
            {t("foundry.summary")}
          </p>
        </div>
        <button
          type="button"
          className="foundry-refresh"
          onClick={() => void loadWorkspaces()}
          aria-label={t("foundry.refresh")}
        >
          <Refresh size={16} />
          {t("foundry.refresh")}
        </button>
      </header>

      {state.kind === "loading" && (
        <div className="foundry-panel">
          <span className="skeleton skeleton-md" />
          <span className="skeleton skeleton-sm" />
        </div>
      )}

      {state.kind === "unavailable" && (
        <div className="foundry-panel foundry-unavailable">
          <AlertIcon size={16} />
          <div>
            <strong>{t("foundry.unavailable")}</strong>
            <p className="foundry-reason">{state.reason}</p>
            <p className="foundry-hint">
              {t("foundry.unavailableHint")}
            </p>
          </div>
        </div>
      )}

      {state.kind === "ready" && (
        <>
          <section className="foundry-panel">
            <h2 className="foundry-section-title">
              {t("foundry.workspaces")}
            </h2>
            <p className="foundry-owner">
              <Check size={14} />
              {t("foundry.owner")} {state.owner || "unknown"}
            </p>
            {state.workspaces.length === 0 ? (
              <p className="foundry-empty">
                {t("foundry.noWorkspaces")}
              </p>
            ) : (
              <div className="foundry-workspace-list">
                {state.workspaces.map((w) => (
                  <button
                    key={w.workspaceId}
                    type="button"
                    className={`foundry-workspace ${selected === w.workspaceId ? "active" : ""}`}
                    onClick={() => setSelected(w.workspaceId)}
                  >
                    <span className="foundry-workspace-id">{w.workspaceId}</span>
                    <span className="foundry-workspace-role">{w.role}</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="foundry-panel">
            <h2 className="foundry-section-title">
              {t("foundry.ontologies")}
            </h2>
            {ontologies === null ? (
              <span className="skeleton skeleton-sm" />
            ) : ontologies.length === 0 ? (
              <p className="foundry-empty">
                {t("foundry.noOntologies")}
              </p>
            ) : (
              <ul className="foundry-list">
                {ontologies.map((o, i) => (
                  <li key={i} className="foundry-list-item">
                    <Database size={14} />
                    <code>{JSON.stringify(o).slice(0, 120)}</code>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="foundry-panel">
            <h2 className="foundry-section-title">
              {t("foundry.connectors")}
            </h2>
            {kinds === null ? (
              <span className="skeleton skeleton-sm" />
            ) : kinds.length === 0 ? (
              <p className="foundry-empty">
                {t("foundry.noKinds")}
              </p>
            ) : (
              <ul className="foundry-kind-list">
                {kinds.map((k) => (
                  <li key={k} className="foundry-kind">
                    {k}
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

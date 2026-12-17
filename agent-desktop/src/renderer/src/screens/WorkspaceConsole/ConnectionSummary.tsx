import { useI18n } from "../../components/useI18n";
import type { WorkspaceConsoleState } from "./useWorkspaceConsoleData";

export default function ConnectionSummary({
  probe,
}: {
  probe: WorkspaceConsoleState["probe"];
}): React.JSX.Element {
  const { t } = useI18n();
  const statusLabel = probe?.reachable
    ? t("workspaceConsole.statusReachable", { defaultValue: "Reachable" })
    : probe
      ? t("workspaceConsole.statusUnreachable", {
          defaultValue: "Not reachable",
        })
      : t("workspaceConsole.statusUnknown", { defaultValue: "Unknown" });
  const detailRefused =
    probe?.reachable && (probe.infoRefused || probe.stackRefused);

  return (
    <section
      className="workspace-control-section"
      aria-labelledby="workspace-control-connection-title"
    >
      <div className="workspace-control-section-heading">
        <div>
          <h2
            id="workspace-control-connection-title"
            className="workspace-control-section-title"
          >
            {t("workspaceConsole.connectionTitle", {
              defaultValue: "Connection",
            })}
          </h2>
          <strong>{statusLabel}</strong>
        </div>
        <dl className="workspace-control-connection">
          <div>
            <dt>
              {t("workspaceConsole.resolvedOrigin", {
                defaultValue: "Resolved origin",
              })}
            </dt>
            <dd>
              <code className="workspace-control-code">
                {probe?.baseUrl ??
                  t("workspaceConsole.originUnknown", {
                    defaultValue: "Not resolved",
                  })}
              </code>
            </dd>
          </div>
          {probe?.version ? (
            <div>
              <dt>
                {t("workspaceConsole.serverVersion", {
                  defaultValue: "Reported version",
                })}
              </dt>
              <dd>{probe.version}</dd>
            </div>
          ) : null}
        </dl>
      </div>
      {probe?.error ? (
        <p className="workspace-console-error">{probe.error}</p>
      ) : null}
      {detailRefused ? (
        <p className="workspace-console-error">
          {t("workspaceConsole.probeDetailRefused", {
            defaultValue:
              "The server is up, but it refused the identity or stack read.",
          })}
        </p>
      ) : null}
    </section>
  );
}

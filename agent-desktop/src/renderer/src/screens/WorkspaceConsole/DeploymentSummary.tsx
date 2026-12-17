import type { WorkspaceControlManifest } from "../../../../shared/workspace-control";
import { useI18n } from "../../components/useI18n";

export default function DeploymentSummary({
  manifest,
}: {
  manifest: WorkspaceControlManifest | null;
}): React.JSX.Element {
  const { t } = useI18n();
  const notReported = t("workspaceConsole.notReported", {
    defaultValue: "Not reported",
  });

  return (
    <section
      className="workspace-control-section"
      aria-labelledby="workspace-control-deployment-title"
    >
      <h2
        id="workspace-control-deployment-title"
        className="workspace-control-section-title"
      >
        {t("workspaceConsole.deploymentIdentity", {
          defaultValue: "Deployment identity",
        })}
      </h2>
      {manifest ? (
        <dl className="workspace-control-facts">
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.deploymentServer", {
                defaultValue: "Server",
              })}
            </dt>
            <dd>{manifest.server.name}</dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.deploymentId", {
                defaultValue: "Deployment",
              })}
            </dt>
            <dd>{manifest.server.deployment_id}</dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.buildVersion", {
                defaultValue: "Build",
              })}
            </dt>
            <dd>{manifest.server.version}</dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.buildCommit", {
                defaultValue: "Commit",
              })}
            </dt>
            <dd>{manifest.server.build_commit || notReported}</dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.workspaceIdentity", {
                defaultValue: "Workspace",
              })}
            </dt>
            <dd>
              <span>{manifest.workspace.label}</span>
              <code className="workspace-control-code workspace-control-code-block">
                {manifest.workspace.id}
              </code>
            </dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.runtimeIdentity", {
                defaultValue: "Runtime",
              })}
            </dt>
            <dd>
              <span>{manifest.runtime.provider}</span>
              <code className="workspace-control-code workspace-control-code-block">
                {manifest.runtime.base_url}
              </code>
            </dd>
          </div>
        </dl>
      ) : (
        <p className="workspace-console-muted">
          {t("workspaceConsole.deploymentUnverified", {
            defaultValue:
              "Deployment identity is unverified until the manifest is readable.",
          })}
        </p>
      )}
    </section>
  );
}

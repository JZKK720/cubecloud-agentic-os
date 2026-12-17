import type { WorkspaceControlManifest } from "../../../../shared/workspace-control";
import { useI18n } from "../../components/useI18n";

export default function AuthoritySummary({
  manifest,
}: {
  manifest: WorkspaceControlManifest;
}): React.JSX.Element {
  const { t } = useI18n();
  const notReported = t("workspaceConsole.notReported", {
    defaultValue: "Not reported",
  });
  const notDeclared = t("workspaceConsole.notDeclared", {
    defaultValue: "None declared",
  });
  const scopes =
    manifest.auth.delegated_scopes.length > 0
      ? manifest.auth.delegated_scopes.join(", ")
      : notDeclared;
  const lifecycleOwner = manifest.lifecycle.owner || notReported;

  return (
    <div className="workspace-control-summary-grid">
      <section
        className="workspace-control-section"
        aria-labelledby="workspace-control-scope-title"
      >
        <h2
          id="workspace-control-scope-title"
          className="workspace-control-section-title"
        >
          {t("workspaceConsole.scopeSummary", {
            defaultValue: "Scope summary",
          })}
        </h2>
        <h3 className="workspace-control-subtitle">
          {t("workspaceConsole.authSummary", {
            defaultValue: "Authentication",
          })}
        </h3>
        <dl className="workspace-control-facts">
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.authState", {
                defaultValue: "Authentication",
              })}
            </dt>
            <dd>
              {manifest.auth.enabled
                ? t("workspaceConsole.authEnabled", {
                    defaultValue: "Enabled",
                  })
                : t("workspaceConsole.authDisabled", {
                    defaultValue: "Disabled",
                  })}
            </dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.authMode", {
                defaultValue: "Mode",
              })}
            </dt>
            <dd>{manifest.auth.mode}</dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.delegatedScopes", {
                defaultValue: "Delegated scopes",
              })}
            </dt>
            <dd>
              <code className="workspace-control-code">{scopes}</code>
            </dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.capabilityCount", {
                defaultValue: "Capabilities",
              })}
            </dt>
            <dd>{manifest.capabilities.length}</dd>
          </div>
        </dl>
      </section>

      <section
        className="workspace-control-section"
        aria-labelledby="workspace-control-lifecycle-title"
      >
        <h2
          id="workspace-control-lifecycle-title"
          className="workspace-control-section-title"
        >
          {t("workspaceConsole.lifecycleSummary", {
            defaultValue: "Lifecycle",
          })}
        </h2>
        <dl className="workspace-control-facts">
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.lifecycleOwner", {
                defaultValue: "Owner",
              })}
            </dt>
            <dd>{lifecycleOwner}</dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.lifecycleMode", {
                defaultValue: "Mode",
              })}
            </dt>
            <dd>{manifest.lifecycle.mode}</dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.composeProject", {
                defaultValue: "Compose project",
              })}
            </dt>
            <dd>{manifest.lifecycle.compose_project || notReported}</dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.lifecycleAdoption", {
                defaultValue: "Adoption",
              })}
            </dt>
            <dd>
              {manifest.lifecycle.adoptable
                ? t("workspaceConsole.lifecycleAdoptable", {
                    defaultValue: "Available through a later workflow",
                  })
                : t("workspaceConsole.lifecycleNotAdoptable", {
                    defaultValue: "Not available",
                  })}
            </dd>
          </div>
        </dl>
        <p className="workspace-control-section-detail">
          {manifest.lifecycle.mode === "external-attach"
            ? t("workspaceConsole.lifecycleExternalAttach", {
                defaultValue:
                  "External attach keeps lifecycle ownership with the declared owner. This Overview inspects the deployment but cannot start or stop it.",
              })
            : t("workspaceConsole.lifecycleInspectOnly", {
                defaultValue:
                  "Lifecycle remains inspect-only until the ownership workflow proves control.",
              })}
        </p>
      </section>
    </div>
  );
}

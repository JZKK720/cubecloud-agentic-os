import { useI18n } from "../../components/useI18n";
import type { WorkspaceConsoleState } from "./useWorkspaceConsoleData";

type ContractState =
  | "valid"
  | "unsupported"
  | "hash-mismatch"
  | "refused"
  | "unavailable";

export default function ContractSummary({
  manifest,
  probe,
}: {
  manifest: WorkspaceConsoleState["manifest"];
  probe: WorkspaceConsoleState["probe"];
}): React.JSX.Element {
  const { t } = useI18n();
  const refused =
    manifest.status === "unauthenticated" || manifest.status === "out_of_scope";
  const contractState: ContractState = refused
    ? "refused"
    : manifest.status === "server_error" ||
        manifest.status === "unreachable"
      ? "unavailable"
      : manifest.status === "unsupported" ||
        probe?.contractDrift === "unsupported"
      ? "unsupported"
      : probe?.contractDrift === "hash-mismatch"
        ? "hash-mismatch"
        : manifest.data && probe?.contractDrift === "none"
          ? "valid"
          : "unavailable";
  const contractStatus = {
    valid: {
      label: t("workspaceConsole.contractValid", {
        defaultValue: "Valid match",
      }),
      detail: t("workspaceConsole.contractValidDetail", {
        defaultValue:
          "The live manifest contract hash matches this desktop build.",
      }),
    },
    unsupported: {
      label: t("workspaceConsole.contractUnsupported", {
        defaultValue: "Unsupported",
      }),
      detail: t("workspaceConsole.contractUnsupportedDetail", {
        defaultValue:
          "This workspace does not expose a compatible control manifest.",
      }),
    },
    "hash-mismatch": {
      label: t("workspaceConsole.contractHashMismatch", {
        defaultValue: "Hash mismatch",
      }),
      detail: t("workspaceConsole.contractHashMismatchDetail", {
        defaultValue: "The live contract hash differs from this desktop build.",
      }),
    },
    refused: {
      label: t("workspaceConsole.contractRefused", {
        defaultValue: "Refused",
      }),
      detail:
        manifest.status === "unauthenticated"
          ? t("workspaceConsole.contractRefusedAuth", {
              defaultValue:
                "The workspace requires sign-in before it will share the control manifest.",
            })
          : t("workspaceConsole.contractRefusedScope", {
              defaultValue:
                "The signed-in identity is outside the manifest delegated scope.",
            }),
    },
    unavailable: {
      label: t("workspaceConsole.contractUnavailable", {
        defaultValue: "Unavailable",
      }),
      detail: t("workspaceConsole.contractUnavailableDetail", {
        defaultValue: "The control manifest could not be verified.",
      }),
    },
  }[contractState];

  return (
    <section
      className="workspace-control-section"
      aria-labelledby="workspace-control-contract-title"
    >
      <div className="workspace-control-section-heading">
        <h2
          id="workspace-control-contract-title"
          className="workspace-control-section-title"
        >
          {t("workspaceConsole.contractHealth", {
            defaultValue: "Contract health",
          })}
        </h2>
        <span
          className="workspace-control-contract-status"
          data-state={contractState}
        >
          {contractStatus.label}
        </span>
      </div>
      <p className="workspace-control-section-detail">
        {contractStatus.detail}
      </p>
      {manifest.error ? (
        <p className="workspace-console-muted">{manifest.error}</p>
      ) : null}
      {manifest.data ? (
        <dl className="workspace-control-facts">
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.openapiVersion", {
                defaultValue: "OpenAPI",
              })}
            </dt>
            <dd>{manifest.data.contract.openapi_version}</dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.operationCount", {
                defaultValue: "Operations",
              })}
            </dt>
            <dd>{manifest.data.contract.operation_count}</dd>
          </div>
          <div className="workspace-control-fact">
            <dt>
              {t("workspaceConsole.openapiHash", {
                defaultValue: "Contract hash",
              })}
            </dt>
            <dd>
              <code className="workspace-control-code">
                {manifest.data.contract.openapi_hash}
              </code>
            </dd>
          </div>
        </dl>
      ) : null}
    </section>
  );
}

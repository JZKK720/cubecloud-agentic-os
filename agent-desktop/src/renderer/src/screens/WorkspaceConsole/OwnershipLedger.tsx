import type { WorkspaceControlManifest } from "../../../../shared/workspace-control";
import { useI18n } from "../../components/useI18n";

export default function OwnershipLedger({
  manifest,
}: {
  manifest: WorkspaceControlManifest;
}): React.JSX.Element {
  const { t } = useI18n();
  const heading = t("workspaceConsole.ownershipTitle", {
    defaultValue: "Ownership Ledger",
  });
  const columns = {
    resource: t("workspaceConsole.ownershipResource", {
      defaultValue: "Resource",
    }),
    owner: t("workspaceConsole.ownershipOwner", { defaultValue: "Owner" }),
    authority: t("workspaceConsole.ownershipAuthority", {
      defaultValue: "Foundry authority",
    }),
    control: t("workspaceConsole.ownershipControl", {
      defaultValue: "Control mode",
    }),
  };
  const runtimeProvider =
    manifest.runtime.provider.toLowerCase() === "hermes"
      ? "Hermes"
      : manifest.runtime.provider ||
        t("workspaceConsole.ownershipUnknownProvider", {
          defaultValue: "unknown provider",
        });
  const lifecycleOwner =
    manifest.lifecycle.owner ||
    t("workspaceConsole.ownershipUndeclaredOwner", {
      defaultValue: "Not declared",
    });
  const rows = [
    {
      id: "sessions",
      resource: (
        <>
          <span>
            {t("workspaceConsole.ownershipSessions", {
              defaultValue: "Sessions",
            })}
          </span>{" "}
          <span>
            {t("workspaceConsole.ownershipTranscripts", {
              defaultValue: "and transcripts",
            })}
          </span>
        </>
      ),
      owner: "6767",
      authority: t("workspaceConsole.ownershipRead", {
        defaultValue: "Read",
      }),
      control: t("workspaceConsole.ownershipReadOnly", {
        defaultValue: "Read only",
      }),
    },
    {
      id: "agents",
      resource: (
        <>
          <span>
            {t("workspaceConsole.ownershipAgents", {
              defaultValue: "Agents",
            })}
          </span>{" "}
          <span>
            {t("workspaceConsole.ownershipRunners", {
              defaultValue: "and runners",
            })}
          </span>
        </>
      ),
      owner: "6767 runtime",
      authority: t("workspaceConsole.ownershipApprovePromotion", {
        defaultValue: "Read and promote by approval",
      }),
      control: t("workspaceConsole.ownershipApprovalGated", {
        defaultValue: "Read only with approval-gated promotion",
      }),
    },
    {
      id: "models",
      resource: (
        <>
          <span>
            {t("workspaceConsole.ownershipModels", {
              defaultValue: "Models",
            })}
          </span>{" "}
          <span>
            {t("workspaceConsole.ownershipProviders", {
              defaultValue: "and providers",
            })}
          </span>
        </>
      ),
      owner: `Foundry/${runtimeProvider}`,
      authority: t("workspaceConsole.ownershipConfigure", {
        defaultValue: "Configure",
      }),
      control: t("workspaceConsole.ownershipConfigurable", {
        defaultValue: "Configurable",
      }),
    },
    {
      id: "helix",
      resource: t("workspaceConsole.ownershipHelix", {
        defaultValue: "Helix ontology",
      }),
      owner: t("workspaceConsole.ownershipHelixOwner", {
        defaultValue: "Helix Foundry",
      }),
      authority: t("workspaceConsole.ownershipRead", {
        defaultValue: "Read",
      }),
      control: t("workspaceConsole.ownershipHelixReadOnly", {
        defaultValue: "Read only through Helix",
      }),
    },
    {
      id: "lifecycle",
      resource: t("workspaceConsole.ownershipLifecycle", {
        defaultValue: "Lifecycle",
      }),
      owner: lifecycleOwner,
      authority: manifest.lifecycle.adoptable
        ? t("workspaceConsole.ownershipInspectOrAdopt", {
            defaultValue: "Inspect or adopt",
          })
        : t("workspaceConsole.ownershipInspect", {
            defaultValue: "Inspect",
          }),
      control: manifest.lifecycle.adoptable
        ? t("workspaceConsole.ownershipAdoptionGated", {
            defaultValue: "Adoption-gated",
          })
        : t("workspaceConsole.ownershipNotAdoptable", {
            defaultValue: "Read only (not adoptable)",
          }),
    },
  ];

  return (
    <section
      className="workspace-control-ledger workspace-control-ledger-responsive"
      aria-labelledby="workspace-control-ownership-title"
    >
      <h2
        id="workspace-control-ownership-title"
        className="workspace-control-ledger-title"
      >
        {heading}
      </h2>
      <div className="workspace-control-ledger-table-region">
        <table
          className="workspace-control-ledger-table"
          aria-labelledby="workspace-control-ownership-title"
        >
          <thead className="workspace-control-ledger-head">
            <tr>
              <th scope="col">{columns.resource}</th>
              <th scope="col">{columns.owner}</th>
              <th scope="col">{columns.authority}</th>
              <th scope="col">{columns.control}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="workspace-control-ledger-row">
                <th
                  scope="row"
                  className="workspace-control-ledger-key"
                  data-label={columns.resource}
                >
                  {row.resource}
                </th>
                <td
                  className="workspace-control-ledger-value"
                  data-label={columns.owner}
                >
                  {row.owner}
                </td>
                <td
                  className="workspace-control-ledger-value"
                  data-label={columns.authority}
                >
                  {row.authority}
                </td>
                <td
                  className="workspace-control-ledger-value"
                  data-label={columns.control}
                >
                  {row.control}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

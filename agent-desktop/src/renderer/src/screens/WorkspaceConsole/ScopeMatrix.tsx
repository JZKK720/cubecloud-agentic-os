import type { WorkspaceControlManifest } from "../../../../shared/workspace-control";
import { WORKSPACE_CONSOLE_SCOPES } from "../../../../shared/workspace-scopes";
import { useI18n } from "../../components/useI18n";
import ScopeMatrixRow from "./ScopeMatrixRow";

export default function ScopeMatrix({
  manifest,
  grantedScopes,
  signedIn = grantedScopes.length > 0,
}: {
  manifest: WorkspaceControlManifest;
  grantedScopes: readonly string[];
  signedIn?: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const grantSet = new Set(grantedScopes);
  const supportedScopes = new Set(
    manifest.capabilities.flatMap((capability) => capability.scopes),
  );
  const notDeclared = t("workspaceConsole.scopeNotDeclared", {
    defaultValue: "Not declared",
  });
  const capabilityRows = manifest.capabilities.flatMap(
    (capability, capabilityIndex) => {
      const scopes: Array<string | null> =
        capability.scopes.length > 0 ? capability.scopes : [null];
      return scopes.map((scope, scopeIndex) => ({
        key: `${capability.id}-${scope ?? "unscoped"}-${capabilityIndex}-${scopeIndex}`,
        capabilityId: capability.id,
        owner: capability.owner,
        readOnly: capability.read_only,
        methods: capability.methods,
        pathPrefixes: capability.path_prefixes,
        scope,
        supported: true,
      }));
    },
  );
  const rows = [
    ...capabilityRows,
    ...WORKSPACE_CONSOLE_SCOPES.filter(
      (scope) => !supportedScopes.has(scope),
    ).map((scope) => ({
      key: `unsupported-${scope}`,
      capabilityId: t("workspaceConsole.scopeRequestedAccess", {
        defaultValue: "Requested access",
      }),
      owner: null,
      readOnly: null,
      methods: [],
      pathPrefixes: [],
      scope,
      supported: false,
    })),
  ];

  const columns = {
    capability: t("workspaceConsole.scopeCapability", {
      defaultValue: "Capability",
    }),
    access: t("workspaceConsole.scopeAccess", { defaultValue: "Access" }),
    scope: t("workspaceConsole.scopeScope", { defaultValue: "Scope" }),
    authority: t("workspaceConsole.scopeAuthority", {
      defaultValue: "Authority",
    }),
    owner: t("workspaceConsole.scopeOwner", { defaultValue: "Owner" }),
  };
  const labels = {
    methods: t("workspaceConsole.scopeMethods", { defaultValue: "Methods" }),
    pathPrefixes: t("workspaceConsole.scopePathPrefixes", {
      defaultValue: "Path prefixes",
    }),
  };

  return (
    <section
      className="workspace-control-ledger workspace-control-ledger-responsive"
      aria-labelledby="workspace-scope-matrix-title"
    >
      <h4
        id="workspace-scope-matrix-title"
        className="workspace-control-ledger-title"
      >
        {t("workspaceConsole.scopeMatrixTitle", {
          defaultValue: "Access and scope matrix",
        })}
      </h4>
      <p className="workspace-console-muted">
        {t("workspaceConsole.scopeMatrixHint", {
          defaultValue:
            "Methods and path prefixes come from the workspace manifest. Authority text comes from the current desktop credential.",
        })}
      </p>
      <div className="workspace-control-ledger-table-region">
        <table
          className="workspace-control-ledger-table"
          aria-labelledby="workspace-scope-matrix-title"
        >
          <thead className="workspace-control-ledger-head">
            <tr>
              <th scope="col">{columns.capability}</th>
              <th scope="col">{columns.access}</th>
              <th scope="col">{columns.scope}</th>
              <th scope="col">{columns.authority}</th>
              <th scope="col">{columns.owner}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <ScopeMatrixRow
                key={row.key}
                row={row}
                columns={columns}
                labels={labels}
                notDeclared={notDeclared}
                authEnabled={manifest.auth.enabled}
                signedIn={signedIn}
                grantSet={grantSet}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

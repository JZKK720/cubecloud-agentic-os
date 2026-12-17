import {
  Alert,
  CheckCircle,
  KeyRound,
  ShieldCheck,
  XCircle,
} from "../../assets/icons";
import { useI18n } from "../../components/useI18n";

type ScopeStatus =
  | "granted"
  | "missing"
  | "sign-in"
  | "local-authority"
  | "unsupported";

type ScopeMatrixRowData = {
  capabilityId: string;
  owner: string | null;
  readOnly: boolean | null;
  methods: string[];
  pathPrefixes: string[];
  scope: string | null;
  supported: boolean;
};

type ColumnName = "capability" | "access" | "scope" | "authority" | "owner";

type Props = {
  row: ScopeMatrixRowData;
  columns: Record<ColumnName, string>;
  labels: Record<"methods" | "pathPrefixes", string>;
  notDeclared: string;
  authEnabled: boolean;
  signedIn: boolean;
  grantSet: ReadonlySet<string>;
};

const STATUS_LABELS = {
  granted: ["workspaceConsole.scopeGranted", "Granted"],
  missing: ["workspaceConsole.scopeMissing", "Missing"],
  "sign-in": ["workspaceConsole.scopeSignInRequired", "Sign-in required"],
  "local-authority": [
    "workspaceConsole.scopeLocalAuthority",
    "Local authority",
  ],
  unsupported: [
    "workspaceConsole.scopeUnsupported",
    "Not supported by this server",
  ],
} as const;

const STATUS_ICONS = {
  granted: CheckCircle,
  missing: XCircle,
  "sign-in": KeyRound,
  "local-authority": ShieldCheck,
  unsupported: Alert,
} as const;

function rowStatus(
  row: ScopeMatrixRowData,
  authEnabled: boolean,
  signedIn: boolean,
  grantSet: ReadonlySet<string>,
): ScopeStatus {
  if (!row.supported) return "unsupported";
  if (!authEnabled) return "local-authority";
  if (!signedIn) return row.scope === null ? "missing" : "sign-in";
  return row.scope && grantSet.has(row.scope) ? "granted" : "missing";
}

export default function ScopeMatrixRow({
  row,
  columns,
  labels,
  notDeclared,
  authEnabled,
  signedIn,
  grantSet,
}: Props): React.JSX.Element {
  const { t } = useI18n();
  const status = rowStatus(row, authEnabled, signedIn, grantSet);
  const [labelKey, defaultLabel] = STATUS_LABELS[status];
  const authority = t(labelKey, { defaultValue: defaultLabel });
  const StatusIcon = STATUS_ICONS[status];

  return (
    <tr className="workspace-control-ledger-row">
      <th
        scope="row"
        className="workspace-control-ledger-key"
        data-label={columns.capability}
      >
        {row.capabilityId}
      </th>
      <td
        className="workspace-control-ledger-value"
        data-label={columns.access}
      >
        <span>
          {row.readOnly === null
            ? t("workspaceConsole.scopeUnavailable", {
                defaultValue: "Not available",
              })
            : row.readOnly
              ? t("workspaceConsole.scopeReadOnly", {
                  defaultValue: "Read only",
                })
              : t("workspaceConsole.scopeReadWrite", {
                  defaultValue: "Read and write",
                })}
        </span>
        <span className="workspace-control-code-block">
          {labels.methods}:{" "}
          <code className="workspace-control-code">
            {row.methods.length > 0 ? row.methods.join(", ") : notDeclared}
          </code>
        </span>
        <span className="workspace-control-code-block">
          {labels.pathPrefixes}:{" "}
          <code className="workspace-control-code">
            {row.pathPrefixes.length > 0
              ? row.pathPrefixes.join(", ")
              : notDeclared}
          </code>
        </span>
      </td>
      <td className="workspace-control-ledger-value" data-label={columns.scope}>
        <code className="workspace-control-code">
          {row.scope ?? notDeclared}
        </code>
      </td>
      <td
        className="workspace-control-ledger-value"
        data-label={columns.authority}
      >
        <span
          className="workspace-control-contract-status"
          data-state={
            status === "granted" || status === "local-authority"
              ? "valid"
              : "unsupported"
          }
          data-status={status}
        >
          <StatusIcon size={12} aria-hidden /> {authority}
        </span>
      </td>
      <td className="workspace-control-ledger-value" data-label={columns.owner}>
        {row.owner ?? notDeclared}
      </td>
    </tr>
  );
}

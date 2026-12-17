// Overview panel - manifest identity, ownership, and contract health (M4).
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import AuthoritySummary from "./AuthoritySummary";
import ConnectionSummary from "./ConnectionSummary";
import ContractSummary from "./ContractSummary";
import DeploymentSummary from "./DeploymentSummary";
import OwnershipLedger from "./OwnershipLedger";
import type { WorkspaceConsoleState } from "./useWorkspaceConsoleData";

export default function OverviewPanel({
  data,
}: {
  data: WorkspaceConsoleState;
}): React.JSX.Element {
  const manifest = data.manifest.data;

  return (
    <div className="workspace-control-overview">
      <ConnectionSummary probe={data.probe} />

      <div className="workspace-control-summary-grid">
        <DeploymentSummary manifest={manifest} />
        <ContractSummary manifest={data.manifest} probe={data.probe} />
      </div>

      {manifest ? (
        <>
          <OwnershipLedger manifest={manifest} />
          <AuthoritySummary manifest={manifest} />
        </>
      ) : null}
    </div>
  );
}

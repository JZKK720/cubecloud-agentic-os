// ReadState - one render slot for every read outcome.
//
// The console's honesty problem was structural: each panel decided for itself
// what an empty array meant, and each decided "nothing to show". This component
// makes the decision once, from the outcome's `status`, so a panel cannot
// accidentally present a failure as an absence. `partial` keeps the
// successful rows visible while naming the degraded read.
//
// Deliberately NOT an error toast/banner: a healthy local workspace with no
// sessions must stay visually quiet. Only non-`ok` states get an affordance,
// and each one is named differently because each needs a different operator
// action.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useI18n } from "../../components/useI18n";
import type { ReadOutcome, ReadStatus } from "./useWorkspaceConsoleData";

export default function ReadState<T>({
  outcome,
  emptyLabel,
  onGoToIdentity,
  children,
}: {
  outcome: ReadOutcome<T>;
  /** Shown only when the read genuinely succeeded and returned nothing. */
  emptyLabel: string;
  onGoToIdentity?: () => void;
  children: (data: T) => React.JSX.Element;
}): React.JSX.Element {
  const { t } = useI18n();

  if (outcome.status === "ok") {
    const isEmpty = Array.isArray(outcome.data)
      ? outcome.data.length === 0
      : outcome.data === null;
    if (isEmpty) {
      return (
        <p
          className="workspace-console-muted"
          data-read-state="empty"
          role="status"
        >
          {emptyLabel}
        </p>
      );
    }
    return children(outcome.data);
  }

  if (outcome.status === "partial") {
    return (
      <>
        <div
          className="workspace-console-readstate"
          data-read-state="partial"
          role="status"
        >
          <p className="workspace-console-error">
            {t("workspaceConsole.readPartial", {
              defaultValue:
                "Some workspace data could not be read. Showing the available results.",
            })}
          </p>
          {outcome.error && (
            <p className="workspace-console-muted">{outcome.error}</p>
          )}
        </div>
        {children(outcome.data)}
      </>
    );
  }

  const label: Record<Exclude<ReadStatus, "ok" | "partial">, string> = {
    unauthenticated: t("workspaceConsole.readUnauthenticated", {
      defaultValue: "Not signed in to this workspace.",
    }),
    out_of_scope: t("workspaceConsole.readOutOfScope", {
      defaultValue:
        "Your sign-in cannot read this surface. It is outside the delegated scope.",
    }),
    stubbed: t("workspaceConsole.readStubbed", {
      defaultValue: "This surface is not available in this build.",
    }),
    unsupported: t("workspaceConsole.readUnsupported", {
      defaultValue: "This workspace build does not offer this surface.",
    }),
    server_error: t("workspaceConsole.readServerError", {
      defaultValue: "The workspace reported an error for this surface.",
    }),
    unreachable: t("workspaceConsole.readUnreachable", {
      defaultValue: "Could not reach the workspace for this surface.",
    }),
  };

  return (
    <div
      className="workspace-console-readstate"
      data-read-state={outcome.status}
      role={
        outcome.status === "server_error" || outcome.status === "unreachable"
          ? "alert"
          : "status"
      }
    >
      <p className="workspace-console-error">{label[outcome.status]}</p>
      {outcome.status === "unauthenticated" && onGoToIdentity && (
        <button className="btn btn-secondary" onClick={onGoToIdentity}>
          {t("workspaceConsole.readSignIn", { defaultValue: "Go to Identity" })}
        </button>
      )}
      {outcome.error && (
        <p className="workspace-console-muted">{outcome.error}</p>
      )}
    </div>
  );
}

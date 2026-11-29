// ConfirmDialog — destructive-action confirmation.
//
// Why it exists: stopping the messaging gateway is a process-affecting,
// operator-visible action, and the Gateway screen did it on a single click
// with no confirmation. The gateway serves every enabled IM platform, so a
// mis-click silently takes the operator's agent offline.
//
// The transport is non-forgeable since d70fcd5; this is the other half — 
// an explicit intent check on the action that actually stops something.
//
// Rendered on Astryx's AlertDialog (WAI-ARIA alertdialog: labelled title,
// described consequence, autofocus on the cancel action, Escape cancels).
// The backdrop does not dismiss — only an explicit choice does — which is
// the correct behaviour for an action that takes a gateway offline. Callers
// that gate a non-destructive confirmation get `destructive: false` and the
// action button restyles to a primary variant.

import { AlertDialog } from "@astryxdesign/core/AlertDialog";

export interface ConfirmDialogProps {
  /** Dialog heading, e.g. "Stop the gateway?" */
  title: string;
  /** One or two sentences naming the consequence. */
  body: string;
  /** Label for the affirmative (destructive) action. */
  confirmLabel: string;
  /** Label for the safe action. */
  cancelLabel: string;
  /** Tints the confirm button as destructive. */
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel,
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps): React.JSX.Element {
  return (
    <AlertDialog
      isOpen
      onOpenChange={(open) => {
        // AlertDialog only ever reports `false` (Escape, the cancel action).
        // The backdrop does not dismiss an alert dialog.
        if (!open) onCancel();
      }}
      title={title}
      description={body}
      actionLabel={confirmLabel}
      cancelLabel={cancelLabel}
      actionVariant={destructive ? "destructive" : "primary"}
      onAction={onConfirm}
    />
  );
}

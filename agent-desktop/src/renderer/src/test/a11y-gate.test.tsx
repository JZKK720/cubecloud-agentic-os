/**
 * Accessibility regression gate.
 *
 * Astryx supplies the ARIA contract for every dialog primitive in the app.
 * This gate exists so a future change cannot quietly drop that contract.
 *
 * Two layers, deliberately:
 *
 *   1. `toHaveAccessibleName()` on every dialog. This is the assertion that
 *      actually catches the regression we already shipped once: a `<Dialog>`
 *      whose header is a bare `<h2>` renders no `aria-label`/
 *      `aria-labelledby` at all, so the dialog is anonymous. axe cannot see
 *      this — `aria-dialog-name` only evaluates elements carrying an explicit
 *      `role` attribute, and a native `<dialog>` element has none (verified:
 *      `<dialog open>` unnamed reports zero violations). So the name is
 *      asserted directly rather than inferred.
 *
 *   2. `runOnly` axe pass over the rules the product commits to. `runOnly`
 *      scopes execution; a `rules` map only toggles individual rules and
 *      would still fail on anything else axe has enabled by default.
 *
 * Scope is the dialog surfaces, not whole pages: rendering a full screen
 * pulls the runtime/gateway mocks and drowns the signal.
 */

import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import * as matchers from "vitest-axe/matchers";
import { expect, describe, it, beforeAll } from "vitest";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { Button } from "@astryxdesign/core/Button";

beforeAll(() => {
  expect.extend(matchers);
});

/**
 * Rules the product holds itself to. `aria-dialog-name` covers the
 * role-based dialogs (AlertDialog); native `<dialog>` needs layer 1 above.
 */
const RULE_VALUES = [
  "aria-dialog-name",
  "aria-required-attr",
  "aria-roles",
  "aria-valid-attr-value",
  "aria-valid-attr",
  "button-name",
  "duplicate-id-aria",
  "label",
  "nested-interactive",
  "role-img-alt",
];

async function audit(): Promise<void> {
  const results = await axe(document.body, {
    runOnly: { type: "rule", values: RULE_VALUES },
  });
  expect(results).toHaveNoViolations();
}

describe("a11y gate — dialogs", () => {
  it("ConfirmDialog exposes a named alertdialog", async () => {
    render(
      <ConfirmDialog
        title="Stop the gateway?"
        body="Every enabled IM platform goes offline."
        confirmLabel="Stop gateway"
        cancelLabel="Cancel"
        destructive
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole("alertdialog")).toHaveAccessibleName(
      "Stop the gateway?",
    );
    await audit();
  });

  it("AlertDialog names itself from its title", async () => {
    render(
      <AlertDialog
        isOpen
        onOpenChange={() => {}}
        title="Delete this session?"
        description="The transcript is removed from disk."
        actionLabel="Delete"
        cancelLabel="Cancel"
        onAction={() => {}}
      />,
    );
    expect(screen.getByRole("alertdialog")).toHaveAccessibleName(
      "Delete this session?",
    );
    await audit();
  });

  it("DialogHeader names the dialog it is placed in", async () => {
    render(
      <Dialog isOpen onOpenChange={() => {}} purpose="form">
        <Layout
          header={<DialogHeader title="Add a model" />}
          content={<LayoutContent>Body copy</LayoutContent>}
        />
      </Dialog>,
    );
    expect(document.querySelector("dialog")).toHaveAccessibleName(
      "Add a model",
    );
    await audit();
  });

  it("a bare <h2> header leaves the dialog unnamed (the trap this gate guards)", async () => {
    render(
      <Dialog isOpen onOpenChange={() => {}} purpose="form">
        <Layout
          header={<h2>Add a model</h2>}
          content={<LayoutContent>Body copy</LayoutContent>}
        />
      </Dialog>,
    );
    // Documents the failure mode. axe reports nothing here, which is why the
    // accessible-name assertion above exists.
    expect(document.querySelector("dialog")).not.toHaveAccessibleName();
    await audit();
  });

  it("Dialog with an explicit aria-label is named (image lightboxes)", async () => {
    render(
      <Dialog
        isOpen
        onOpenChange={() => {}}
        purpose="info"
        padding={0}
        aria-label="screenshot.png"
      >
        <img alt="screenshot" src="data:image/png;base64,iVBORw0KGgo=" />
      </Dialog>,
    );
    expect(document.querySelector("dialog")).toHaveAccessibleName(
      "screenshot.png",
    );
    await audit();
  });

  it("composed footer buttons all carry accessible names", async () => {
    render(
      <Dialog isOpen onOpenChange={() => {}} purpose="form">
        <Layout
          header={<DialogHeader title="Settings" />}
          content={<LayoutContent>Body</LayoutContent>}
          footer={
            <LayoutFooter hasDivider>
              <Button variant="secondary" size="sm" label="Cancel" />
              <Button variant="primary" size="sm" label="Save" />
            </LayoutFooter>
          }
        />
      </Dialog>,
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    await audit();
  });
});

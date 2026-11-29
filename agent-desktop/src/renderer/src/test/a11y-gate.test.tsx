/**
 * Accessibility regression gate.
 *
 * Astryx supplies the ARIA contract for every dialog, menu, and form
 * primitive in the app. This gate exists so a future change cannot quietly
 * drop that contract: it runs axe-core against the shared dialog surfaces
 * and fails on any violation of the rules we actually committed to
 * (labels, roles, focusable content, duplicate ids).
 *
 * Scope is deliberately narrow. It is not a whole-page audit — rendering a
 * full screen pulls the gateway/runtime mocks, which makes the signal
 * drown in setup noise. The dialogs are where the regressions happened,
 * so the dialogs are what the gate covers.
 */

import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import * as matchers from "vitest-axe/matchers";
import { expect, describe, it, beforeAll } from "vitest";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { Button } from "@astryxdesign/core/Button";

beforeAll(() => {
  expect.extend(matchers);
});

/** Rules the product holds itself to. Anything else axe finds is out of scope. */
const RULES = {
  "aria-required-attr": { enabled: true },
  "aria-roles": { enabled: true },
  "aria-valid-attr-value": { enabled: true },
  "aria-valid-attr": { enabled: true },
  "button-name": { enabled: true },
  "duplicate-id-aria": { enabled: true },
  "label": { enabled: true },
  "nested-interactive": { enabled: true },
  "role-img-alt": { enabled: true },
};

async function audit(): Promise<void> {
  const results = await axe(document.body, { rules: RULES });
  expect(results).toHaveNoViolations();
}

describe("a11y gate — dialogs", () => {
  it("ConfirmDialog exposes an accessible alertdialog", async () => {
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
    await audit();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("AlertDialog names itself when only a title is supplied", async () => {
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
    await audit();
  });

  it("Dialog with header/content/footer has no unnamed controls", async () => {
    render(
      <Dialog isOpen onOpenChange={() => {}} purpose="form">
        <Layout
          header={<h2>Add a model</h2>}
          content={<LayoutContent>Body copy</LayoutContent>}
          footer={
            <LayoutFooter hasDivider>
              <Button variant="secondary" size="sm" label="Cancel" />
              <Button variant="primary" size="sm" label="Save" />
            </LayoutFooter>
          }
        />
      </Dialog>,
    );
    await audit();
  });
});

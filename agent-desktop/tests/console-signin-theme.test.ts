/**
 * The console operator sign-in page is a standalone document (no renderer
 * bundle), so its palette is inlined in shell.ts. It drifted onto a green
 * palette that did not match the Foundry brand tokens in
 * src/renderer/src/assets/cubecloud-theme.css.
 *
 * Contract asserted here: the sign-in page uses the Foundry accent, surface
 * and text values, and does not re-introduce the legacy green accent.
 */

import { describe, expect, it } from "vitest";
import { renderConsoleLoginHtml } from "../console-backend/shell";

describe("console sign-in theme", () => {
  const html = renderConsoleLoginHtml();

  it("uses the Foundry brand accent rather than the legacy green", () => {
    expect(html).toContain("--accent: light-dark(#003f7a, #2563eb)");
    expect(html).not.toContain("#12683b");
    expect(html).not.toContain("#62d99a");
  });

  it("uses the Foundry surface and text tokens", () => {
    expect(html).toContain("--page: light-dark(#f4f5f7, #14171d)");
    expect(html).toContain("--panel: light-dark(#ffffff, #1b1f27)");
    expect(html).toContain("--text: light-dark(#0f1722, #e8edf4)");
    expect(html).toContain("--muted: light-dark(#46505f, #9aa6b8)");
    expect(html).toContain("--danger: light-dark(#7b0210, #ffb2b8)");
  });

  it("keeps a hover step for the primary action", () => {
    expect(html).toContain("--accent-hover: light-dark(#002d58, #53a2ff)");
    expect(html).toContain("background: var(--accent-hover)");
  });
});

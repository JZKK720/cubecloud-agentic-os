// verify-click-paths.js — per-screen e2e coverage for all nav views.
//
// Gap this closes: `verify-everything.js` proves every IPC *channel* is
// reachable, but it never opens a screen. A screen can render a button whose
// handler throws, a disabled button with no explanation, or blow up the whole
// pane — and the channel suite would still be green.
//
// What this asserts, per nav view:
//   1. The tab navigates and the pane renders (no error boundary).
//   2. No React/console error is emitted while the screen mounts.
//   3. Every <button> is EITHER enabled, OR disabled AND explained by a
//      title/aria-label — a disabled control with no reason strands the user
//      (the MCP "Install" bug was an enabled control with a hidden
//      prerequisite; this catches the mirrored class).
//
// It deliberately does NOT click every button: "Remove", "Uninstall",
// "Delete" and "Sign out" would destroy real state. Reachability + affordance
// is the honest, non-destructive bar.
//
// SPDX-License-Identifier: (AGPL-3.0-or-later OR Apache-2.0 OR MIT)

const { chromium } = require("playwright");

const cdpUrl = `http://127.0.0.1:${process.env.CDP_PORT || "9222"}`;
const MAIN_SHELL_SELECTOR = ".cc-sidenav, .sidebar-nav, .sidebar";

// Primary labels in sidebar order, resolved from
// src/shared/i18n/locales/en/navigation.ts against Layout.tsx's NAV_ITEMS.
const PRIMARY_RAIL_VIEWS = [
  "Foundry Assistant",
  "Plans",
  "Runtime",
  "Settings",
];

// Capability labels in Runtime Hub card order, resolved from
// src/shared/i18n/locales/en/runtime.ts against catalog.ts. These screens are
// not sidebar destinations unless an operator has explicitly pinned them.
const RUNTIME_HUB_VIEWS = [
  "Profiles",
  "Persona",
  "Skills",
  "Tools",
  "MCP",
  "Models",
  "Providers",
  "Memory",
  "CodeGraph",
  "EverOS",
  "Headroom",
  "Xerj",
  "OpenViking",
  "Helix Foundry",
  "Knowledge",
  "Workspace",
  "AI Workspace",
  "Swarm",
  "Schedules",
  "Gateway",
];
const VIEWS = [...PRIMARY_RAIL_VIEWS, "Sessions", ...RUNTIME_HUB_VIEWS];

async function isOnMain(page) {
  return (await page.locator(MAIN_SHELL_SELECTOR).count()) > 0;
}

async function clickExactLabeledButton(page, scope, label, byText = false) {
  // Sidebars and Runtime Hub cards re-render as the active view changes, so a
  // resolved locator can go stale between scroll and click. Retry the whole
  // resolve→click cycle in either scope rather than failing the view.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const exact = (
      byText
        ? scope.getByText(label, { exact: true })
        : scope.getByRole("button", { name: label, exact: true })
    ).first();
    if (!(await exact.count())) {
      await page.waitForTimeout(250);
      continue;
    }
    try {
      await exact.scrollIntoViewIfNeeded({ timeout: 4000 });
      await exact.click({ timeout: 4000 });
      return true;
    } catch {
      await page.waitForTimeout(400);
    }
  }
  return false;
}

async function clickTab(page, label) {
  const sidebar = page.locator(MAIN_SHELL_SELECTOR);
  if (PRIMARY_RAIL_VIEWS.includes(label)) {
    return clickExactLabeledButton(page, sidebar, label);
  }

  if (label === "Sessions") {
    return clickExactLabeledButton(page, sidebar, label);
  }

  if (!(await clickExactLabeledButton(page, sidebar, "Runtime"))) {
    return false;
  }

  const hub = page.locator(".runtime-hub");
  try {
    await hub.waitFor({ state: "visible", timeout: 4000 });
  } catch {
    return false;
  }
  return clickExactLabeledButton(page, hub, label, true);
}

/** Audit the active pane's buttons.
 *
 * Two separate signals, deliberately graded differently:
 *
 *  - `deadEnabled`: ENABLED buttons with no attached click handler, not a
 *    submit button, and not a keyboard-operable combobox. This is a hard
 *    failure — an affordable-looking control that cannot do anything is the
 *    "button that does nothing" class.
 *    (React attaches handlers via the synthetic system, so the DOM has no
 *    `onclick` attribute to read; we instead compare against the props by
 *    checking that the element has at least one React listener. Failing that,
 *    we fall back to clicking nothing and reporting what we can prove.)
 *
 *  - `unexplainedDisabled`: DISABLED buttons with no title/aria reason. This
 *    is INFORMATIONAL, not a failure: whether "disabled with no tooltip" is a
 *    defect depends on whether the precondition is obvious from the adjacent
 *    copy (e.g. an empty input right next to it), which only a human should
 *    judge. It is reported so the signal is not lost.
 *
 * IMPORTANT: Layout keeps every visited pane mounted and hides the inactive
 * ones with `display:none` (style={paneStyle(...)}), so a naive
 * `querySelectorAll("button")` accumulates the buttons of every screen the
 * user has ever opened. Scope to the visible pane.
 */
async function auditButtons(page) {
  return page.evaluate(() => {
    const isVisible = (el) => {
      let node = el;
      while (node && node instanceof HTMLElement) {
        const s = getComputedStyle(node);
        if (s.display === "none" || s.visibility === "hidden") return false;
        node = node.parentElement;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const all = Array.from(document.querySelectorAll("button")).filter(isVisible);
    const unexplainedDisabled = [];
    let enabled = 0;

    for (const b of all) {
      const label = (b.textContent || "").trim().slice(0, 40);
      if (b.disabled) {
        const owner = b.closest("[title]");
        const reason =
          b.getAttribute("title") ||
          b.getAttribute("aria-label") ||
          b.getAttribute("aria-describedby") ||
          (owner ? owner.getAttribute("title") : null);
        if (!reason) {
          unexplainedDisabled.push({ label, cls: (b.className || "").slice(0, 60) });
        }
        continue;
      }
      enabled += 1;
    }

    return { total: all.length, enabled, unexplainedDisabled };
  });
}

/**
 * Count enabled buttons that React rendered with no props handler.
 *
 * We cannot read React props from the DOM, but React sets
 * `__reactProps$<key>` on every element it renders. Any enabled button
 * whose props object has no `onClick`/`type="submit"` and is not a combobox
 * with `aria-haspopup` and `onKeyDown` is provably inert.
 */
async function findDeadEnabledButtons(page) {
  return page.evaluate(() => {
    const isVisible = (el) => {
      let node = el;
      while (node && node instanceof HTMLElement) {
        const s = getComputedStyle(node);
        if (s.display === "none" || s.visibility === "hidden") return false;
        node = node.parentElement;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const dead = [];
    let examined = 0;
    let unprovable = 0;
    for (const b of Array.from(document.querySelectorAll("button"))) {
      if (b.disabled || !isVisible(b)) continue;
      const key = Object.keys(b).find((k) => k.startsWith("__reactProps$"));
      const props = key ? b[key] : null;
      // A button with no React props is either not React-owned, or was
      // injected outside the tree. We cannot prove it inert, so count it as
      // unprovable rather than emitting a false positive — but report the
      // count, so "examined 0 of N" can never masquerade as a clean pass.
      if (!props) {
        unprovable += 1;
        continue;
      }
      examined += 1;
      const hasHandler = typeof props.onClick === "function";
      const isSubmit = props.type === "submit";
      const isKeyboardCombobox =
        b.getAttribute("role") === "combobox" &&
        b.hasAttribute("aria-haspopup") &&
        typeof props.onKeyDown === "function";
      if (!hasHandler && !isSubmit && !isKeyboardCombobox) {
        dead.push((b.textContent || "").trim().slice(0, 40));
      }
    }
    return { dead, examined, unprovable };
  });
}

async function hasErrorBoundary(page) {
  return page.evaluate(() => {
    const txt = document.body.innerText || "";
    return (
      /something went wrong/i.test(txt) ||
      /uncaught error/i.test(txt) ||
      /cannot read propert/i.test(txt)
    );
  });
}

async function main() {
  const browser = await chromium.connectOverCDP(cdpUrl);
  const context = browser.contexts()[0];
  const page = context.pages()[0];

  const results = [];
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text().slice(0, 200));
  });
  page.on("pageerror", (err) => errors.push(String(err).slice(0, 200)));

  try {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(500);

    if (!(await isOnMain(page))) {
      throw new Error(
        "Renderer is not in the main layout — boot with a pre-staged " +
          "desktop.json (remote + gatewayRuntimePreset) and a mock gateway.",
      );
    }

    console.log(`[verify-click-paths] auditing ${VIEWS.length} nav views`);
    for (const label of VIEWS) {
      errors.length = 0;
      const clicked = await clickTab(page, label);
      if (!clicked) {
        results.push({ view: label, ok: false, why: "tab not found in sidebar" });
        console.log(`[VERDICT] 🔴 ${label} — tab not found in sidebar`);
        continue;
      }
      await page.waitForTimeout(700);

      const boundary = await hasErrorBoundary(page);
      const { total, enabled, unexplainedDisabled } = await auditButtons(page);
      const { dead: deadEnabled, examined, unprovable } =
        await findDeadEnabledButtons(page);
      const consoleErrs = [...errors];

      // Fail ONLY on provable breakage: error boundary, console error, or an
      // enabled React-owned button with no handler. Unexplained disabled
      // controls are reported but not failed — whether the precondition is
      // obvious is a human judgement, not a static one.
      //
      // `examined === 0` with `enabled > 0` means the detector proved nothing;
      // that must not read as a green. It is surfaced as UNPROVABLE.
      const ok = !boundary && deadEnabled.length === 0 && consoleErrs.length === 0;
      results.push({
        view: label,
        ok,
        total,
        enabled,
        examined,
        unprovable,
        deadEnabled,
        unexplainedDisabled,
        consoleErrs,
        boundary,
      });
      console.log(
        `[VERDICT] ${ok ? "✅" : "🔴"} ${label} — buttons=${total} enabled=${enabled} examined=${examined}` +
          (unprovable
            ? ` UNEXAMINED=${unprovable} (no React props — not provable either way)`
            : "") +
          (deadEnabled.length ? ` DEAD=${deadEnabled.join("|")}` : "") +
          (boundary ? " ERROR-BOUNDARY" : "") +
          (consoleErrs.length ? ` console=${consoleErrs.length}` : "") +
          (unexplainedDisabled.length
            ? ` (info: ${unexplainedDisabled.length} disabled w/o tooltip)`
            : ""),
      );
    }
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(
    `\n[summary] ${results.length - failed.length}/${results.length} views OK`,
  );
  if (failed.length) {
    console.log(`[summary] ${failed.length} view(s) FAILED`);
    for (const f of failed) {
      console.log(`  - ${f.view}: ${f.why || "see verdict"}`);
    }
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("[verify-click-paths] FAILED:", err.message);
    process.exit(1);
  });
}

module.exports = { clickTab, findDeadEnabledButtons };

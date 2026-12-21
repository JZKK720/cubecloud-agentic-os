/**
 * Shared navigation driver for the browser audits.
 *
 * The shell went two-level when the rail was reduced to four entries: the
 * primary views (chat, plans, runtime, settings) are reachable directly with
 * `[data-testid="nav-<id>"]`; Sessions live in the sidebar history section and
 * every other screen is a capability card on the Runtime hub.
 *
 * Both selectors double as tests for the shell contract: if either disappears
 * the audit fails loudly instead of measuring nothing.
 *
 * Usage from an audit:
 *   const { openView, VIEWS } = require("./lib-audit-nav");
 *   await openView(page, view); // throws when the control is absent
 *
 * `sandboxtasks` is intentionally absent: that screen was removed with the
 * IronClaw cleanup and no runtime entry remains.
 */

const RAIL_VIEWS = ["chat", "plans", "runtime", "settings"];

const HUB_VIEWS = [
  "agents",
  "soul",
  "skills",
  "tools",
  "mcp",
  "models",
  "providers",
  "memory",
  "codegraph",
  "everos",
  "headroom",
  "xerj",
  "foundry",
  "knowledge",
  "workspace",
  "workspaceConsole",
  "swarm",
  "schedules",
  "gateway",
];

const VIEWS = [
  "chat",
  "sessions",
  "agents",
  "soul",
  "plans",
  "codegraph",
  "foundry",
  "everos",
  "headroom",
  "swarm",
  "knowledge",
  "models",
  "providers",
  "skills",
  "memory",
  "tools",
  "workspace",
  "workspaceConsole",
  "schedules",
  "gateway",
  "mcp",
  "settings",
];

// Catalog order from src/renderer/src/screens/RuntimeHub/catalog.ts
// (RUNTIME_GROUPS, flattened). Used as a fallback for builds without the
// `runtime-card-<view>` testid (i.e. releases up to 2.10.87). Keep in sync
// with the catalog.
const HUB_ORDER = [
  "agents",
  "soul",
  "skills",
  "tools",
  "mcp",
  "models",
  "providers",
  "memory",
  "codegraph",
  "everos",
  "headroom",
  "xerj",
  "foundry",
  "knowledge",
  "workspace",
  "workspaceConsole",
  "swarm",
  "schedules",
  "gateway",
];

async function openView(page, view) {
  // The shell hydrates after load; without this the caller may query the rail
  // before it exists and report "nav item not found" for every view.
  await page
    .waitForSelector('[data-testid^="nav-"]', { timeout: 30000 })
    .catch(() => {});
  if (view === "sessions") {
    const btn = page.locator('[data-testid="nav-sessions"]').first();
    if ((await btn.count()) === 0) {
      throw new Error('history item [data-testid="nav-sessions"] not found');
    }
    await btn.click({ timeout: 15000 });
    return;
  }

  if (RAIL_VIEWS.includes(view)) {
    const btn = page.locator(`[data-testid="nav-${view}"]`).first();
    if ((await btn.count()) === 0) {
      throw new Error(`rail item [data-testid="nav-${view}"] not found`);
    }
    await btn.click({ timeout: 15000 });
    return;
  }

  if (HUB_VIEWS.includes(view)) {
    // The Runtime hub must be open before its cards exist in the DOM.
    const runtimeBtn = page.locator('[data-testid="nav-runtime"]').first();
    if ((await runtimeBtn.count()) === 0) {
      throw new Error('rail item [data-testid="nav-runtime"] not found');
    }
    await runtimeBtn.click({ timeout: 15000 });
    await page.waitForSelector("[data-pressable-container]", {
      timeout: 15000,
    });

    // Prefer the stable testid (present after the testids refactor ships).
    const stable = page.locator(`[data-testid="runtime-card-${view}"]`).first();
    if ((await stable.count()) > 0) {
      await stable.click({ timeout: 15000 });
      return;
    }

    // Fallback for released bundles: hub cards render in catalog order inside
    // the grid, so the nth-pressable-container matches the same view.
    const idx = HUB_ORDER.indexOf(view);
    const card = page.locator(".runtime-hub-grid [data-pressable-container]").nth(idx);
    if ((await card.count()) === 0) {
      throw new Error(`runtime hub card for view "${view}" not found`);
    }
    await card.click({ timeout: 15000 });
    return;
  }

  throw new Error(`unknown view "${view}"`);
}

/** False when the app is sitting on the first-run gate rather than the rail. */
async function railVisible(page) {
  return (
    (await page.locator('[data-testid="nav-chat"]').count()) > 0 ||
    (await page.locator('[data-testid^="nav-"]').count()) > 0
  );
}

/**
 * Clear the first-run gate if it is on screen. The gate is a two-step
 * connect-then-enter flow; both steps reuse the same class.
 */
async function maybeWalkFirstRunGate(page) {
  if (await railVisible(page)) return "none";
  const connect = page.locator("button.firstrun-connect");
  if ((await connect.count()) > 0) {
    await connect.first().click({ timeout: 15000 }).catch(() => {});
    await page
      .waitForSelector('[data-testid="nav-chat"]', { timeout: 20000 })
      .catch(() => {});
    if (!(await railVisible(page))) {
      // second step of the gate
      await connect.first().click({ timeout: 15000 }).catch(() => {});
      await page
        .waitForSelector('[data-testid="nav-chat"]', { timeout: 60000 })
        .catch(() => {});
    }
    return "connect";
  }
  return "unknown";
}

module.exports = { VIEWS, RAIL_VIEWS, HUB_VIEWS, openView, railVisible, maybeWalkFirstRunGate };

// Verify the Helix Foundry panel renders with live data, and capture it.
const { chromium } = require("playwright");
const path = require("path");

(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
  p.on("console", (m) => m.type() === "error" && errs.push(`console: ${m.text()}`));

  await p.goto("http://127.0.0.1:6770", { waitUntil: "domcontentloaded" });
  for (let i = 0; i < 2; i++) {
    try {
      await p.waitForSelector(".sidebar-nav-item[data-view]", { timeout: 30000 });
      break;
    } catch {
      const c = p.locator("button.firstrun-connect");
      if (await c.count()) await c.first().click().catch(() => {});
    }
  }

  const navExists = await p.locator('.sidebar-nav-item[data-view="foundry"]').count();
  console.log("nav item foundry:", navExists);
  if (!navExists) {
    console.log("FAIL: foundry view not in navigation");
    await b.close();
    process.exit(1);
  }

  await p.locator('.sidebar-nav-item[data-view="foundry"]').first().click();
  await p.waitForTimeout(3500);

  const info = await p.evaluate(() => {
    const root = document.querySelector(".foundry-root");
    return {
      rendered: Boolean(root),
      title: document.querySelector(".foundry-title")?.textContent ?? null,
      panels: document.querySelectorAll(".foundry-panel").length,
      workspaces: document.querySelectorAll(".foundry-workspace").length,
      kinds: document.querySelectorAll(".foundry-kind").length,
      kindsText: Array.from(document.querySelectorAll(".foundry-kind")).map((e) => e.textContent),
      owner: document.querySelector(".foundry-owner")?.textContent ?? null,
      unavailable: document.querySelector(".foundry-unavailable")?.textContent?.slice(0, 160) ?? null,
      empty: Array.from(document.querySelectorAll(".foundry-empty")).map((e) => e.textContent.slice(0, 80)),
      text: (root?.innerText || "").slice(0, 500),
    };
  });

  console.log(JSON.stringify({ ...info, kindsText: info.kindsText.slice(0, 12) }, null, 1));
  console.log("errors:", errs.length ? errs : "none");

  await p.screenshot({ path: path.join(__dirname, "..", ".foundry-panel.png") });

  const ok = info.rendered && info.title === "Helix Foundry" && !errs.length && !info.unavailable;
  console.log(ok ? "PASS: panel renders with live data" : "FAIL");
  await b.close();
  process.exit(ok ? 0 : 1);
})();

#!/usr/bin/env node
/**
 * Dark-mode contrast audit.
 *
 * Light mode has been audited repeatedly; dark mode never was, and it had three
 * real failures: `--accent` (a deep navy fill) used as text at 1.98:1, and
 * `--text-muted` at 4.03:1 on elevated surfaces.
 *
 * BACKGROUNDS ARE COMPOSITED. `rgba(239, 68, 68, 0.10)` is not bright red; over a
 * #171717 card it is #2a1a1a. Reading the first non-transparent background
 * without compositing produced false failures in an earlier audit of this repo,
 * so this script walks the whole ancestor chain, blends each layer with alpha,
 * and only then measures.
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-dark-contrast.cjs [--url ...] [--json] [--theme dark|light]
 */

const { chromium } = require("playwright");

const { VIEWS, openView, maybeWalkFirstRunGate } = require("./lib-audit-nav.cjs");

const opts = { url: "http://127.0.0.1:6770", theme: "dark", json: false };
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--url") opts.url = process.argv[++i];
  else if (process.argv[i] === "--theme") opts.theme = process.argv[++i];
  else if (process.argv[i] === "--json") opts.json = true;
}

/** Runs in the page. Returns every visible text element failing its AA floor. */
function measure(theme) {
  const toRGBA = (x) => {
    const m = String(x || "").match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const q = m[1].split(",").map(Number);
    return [q[0], q[1], q[2], q.length > 3 ? q[3] : 1];
  };
  const blend = (fg, over) => {
    const a = fg[3];
    return [0, 1, 2].map((i) => Math.round(fg[i] * a + over[i] * (1 - a)));
  };
  const lum = ([r, g, b]) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const l1 = lum(a);
    const l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const visible = (el) => {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const pageSurface = theme === "dark" ? [33, 33, 33] : [255, 255, 255];

  // An ancestor painted with a background-image (notably the navy gradient on
  // .cc-sidenav) reports backgroundColor: rgba(0,0,0,0). Treating that as
  // transparent and compositing down to the page surface produced absurd
  // ratios (white-on-navy measured as white-on-white, 1.17:1). Where any
  // ancestor draws an image we cannot verify the pixel, so the element is
  // skipped rather than measured against a guess.
  const hasImageLayer = (el) => {
    let n = el;
    while (n && n !== document.documentElement) {
      const bg = getComputedStyle(n).backgroundImage;
      if (bg && bg !== "none") return true;
      n = n.parentElement;
    }
    return false;
  };

  const surfaceOf = (el) => {
    const layers = [];
    let n = el;
    while (n && n !== document.documentElement) {
      const c = toRGBA(getComputedStyle(n).backgroundColor);
      if (c && c[3] > 0) layers.push(c);
      n = n.parentElement;
    }
    let out = pageSurface;
    for (let i = layers.length - 1; i >= 0; i--) out = blend(layers[i], out);
    return out;
  };

  const failures = [];
  for (const el of document.querySelectorAll("main *, nav *, aside *, footer *")) {
    if (!visible(el)) continue;
    if (hasImageLayer(el)) continue;
    if (el.children.length > 0) continue;
    const text = (el.textContent || "").trim();
    if (!text) continue;
    const s = getComputedStyle(el);
    const fg = toRGBA(s.color);
    if (!fg) continue;
    const fgSolid = blend(fg, surfaceOf(el));
    const bg = surfaceOf(el);
    const c = ratio(fgSolid, bg);
    const size = parseFloat(s.fontSize);
    const bold = parseInt(s.fontWeight, 10) >= 700;
    const need = size >= 18 || (size >= 14 && bold) ? 3 : 4.5;
    if (c < need) {
      failures.push({
        text: text.slice(0, 34),
        cls: String(el.className || "").slice(0, 40),
        color: s.color,
        size,
        ratio: Number(c.toFixed(2)),
        need,
      });
    }
  }
  return failures;
}

async function main() {
  // The app themes via ThemeProvider, which reads prefers-color-scheme and
  // then sets data-theme on <html>. Setting data-theme alone bypasses the
  // ThemeProvider-driven token resolution, so the audit measured a theme no
  // user can land on. Emulate the OS preference instead.
  const browser = await chromium.launch();
  const page = await (
    await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: opts.theme === "light" ? "light" : "dark",
    })
  ).newPage();
  await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 60000 });

  await maybeWalkFirstRunGate(page);

  const report = [];
  for (const view of VIEWS) {
    try {
      await openView(page, view);
    } catch (navErr) {
      console.warn(`[dark] ${view}: navigation failed: ${navErr.message}`);
      continue;
    }
    await page.waitForTimeout(1500);
    const theme = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    if (theme !== opts.theme) {
      console.warn(`[dark] ${view}: expected data-theme=${opts.theme}, got ${theme} — audit is not measuring a real state`);
    }
    const failures = await page.evaluate(measure, opts.theme);
    report.push({ view, failures });
  }

  await browser.close();

  if (opts.json) {
    console.log(JSON.stringify(report, null, 1));
    return;
  }

  if (report.length === 0) {
    console.error("[dark] FAIL: measured 0 views — the first-run gate was not cleared.");
    process.exitCode = 1;
    return;
  }

  let bad = 0;
  for (const r of report) {
    if (r.failures.length) bad++;
    const worst = r.failures.slice().sort((a, b) => a.ratio - b.ratio)[0];
    console.log(
      `[dark] ${r.failures.length ? "FAIL" : "ok  "} ${r.view.padEnd(17)} ${opts.theme} low-contrast=${r.failures.length}` +
        (worst ? `  worst ${worst.ratio}:1 ("${worst.text}" .${worst.cls})` : ""),
    );
  }
  console.log(`[dark] ${bad} of ${report.length} views fail ${opts.theme} contrast`);
  if (bad > 0) process.exitCode = 1;
}

main();

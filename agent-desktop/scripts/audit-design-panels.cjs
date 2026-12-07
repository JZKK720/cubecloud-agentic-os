#!/usr/bin/env node
/**
 * Design audit: look at the panels and measure what can be measured.
 *
 * Taste is not testable, but several design defects ARE mechanical and this
 * app has already shipped examples of each:
 *
 *   - text that clips or overflows its container (truncated labels, [object
 *     Object] in a value slot)
 *   - contrast below WCAG AA on the rendered colours (computed styles, not
 *     the stylesheet, so theme variables are resolved)
 *   - zero-size or invisible interactive targets (a button nobody can hit)
 *   - layouts that overflow horizontally at a narrow viewport
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-design-panels.cjs [--url ...] [--out dir] [--views a,b]
 */

const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const { VIEWS, openView, maybeWalkFirstRunGate } = require("./lib-audit-nav.cjs");

const opts = { url: "http://127.0.0.1:6770", out: ".design-audit", views: VIEWS };
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--url") opts.url = process.argv[++i];
  else if (process.argv[i] === "--out") opts.out = process.argv[++i];
  else if (process.argv[i] === "--views") opts.views = process.argv[++i].split(",").map((s) => s.trim());
}

/** Relative luminance per WCAG 2.x. */
function lum(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(fg, bg) {
  const L1 = lum(fg), L2 = lum(bg);
  return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
}

const parseRgb = (s) => {
  const m = String(s || "").match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const parts = m[1].split(",").map((v) => parseFloat(v.trim()));
  if (parts.length > 3 && parts[3] === 0) return null; // fully transparent
  return parts.slice(0, 3);
};

async function main() {
  fs.mkdirSync(opts.out, { recursive: true });
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();

  await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 60000 });
  // Walk the first-run gate if present.
  await maybeWalkFirstRunGate(page);

  const report = { url: opts.url, generatedAt: new Date().toISOString(), views: [] };

  for (const view of opts.views) {
    try {
      await openView(page, view);
    } catch (navErr) {
      console.warn(`[design] ${view}: navigation failed: ${navErr.message}`);
      continue;
    }
    await page.waitForTimeout(1400);

    // Screenshot at desktop and narrow width.
    await page.screenshot({ path: path.join(opts.out, `${view}-desktop.png`) });
    await page.setViewportSize({ width: 700, height: 900 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(opts.out, `${view}-narrow.png`) });
    const narrowOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(400);

    const findings = await page.evaluate(() => {
      const out = { clipped: [], lowContrast: [], tinyTargets: [], placeholderText: [], stuckSkeletons: 0, visibleText: "" };
      const visible = (el) => {
        const s = getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };

      // Stuck skeletons: a skeleton visible is normal while loading, but if it
      // is still there 1.4s after mount, the fetch never settled.
      out.stuckSkeletons = Array.from(document.querySelectorAll(".skeleton")).filter(visible).length;

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      let el;
      while ((el = walker.nextNode())) {
        if (!visible(el)) continue;
        const text = (el.textContent || "").trim();

        // Clipped: element's own text is wider/taller than its box AND it
        // hides the overflow, so the user cannot read it.
        const isSkipLink2 =
          (el.getAttribute && (el.getAttribute("href") || "").startsWith("#") && /skip/i.test(text)) ||
          /skip-link/i.test(String(el.className || ""));
        if (el.children.length === 0 && text && !isSkipLink2) {
          const s = getComputedStyle(el);
          const clipped =
            (el.scrollWidth > el.clientWidth + 2 && /hidden|clip/.test(s.overflowX)) ||
            (el.scrollHeight > el.clientHeight + 2 && /hidden|clip/.test(s.overflowY));
          if (clipped) out.clipped.push(text.slice(0, 60));

          if (/\[object \w+\]/.test(text)) out.placeholderText.push(text.slice(0, 60));

          // Contrast for real text. Backgrounds can be alpha (--accent-subtle
          // is rgba(...,0.08)); compositing against black made legible text
          // read as 1.00:1 and buried the one real failure in 94 false ones.
          // Composite every translucent background over the nearest opaque
          // ancestor before measuring.
          const fg = window.getComputedStyle(el).color;
          const toRgba = (s) => {
            const m = String(s || "").match(/rgba?\(([^)]+)\)/);
            if (!m) return null;
            const p = m[1].split(",").map((v) => parseFloat(v.trim()));
            return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
          };
          // Ancestors painted with a background-image (the navy gradient rail
          // is .cc-sidenav) report backgroundColor rgba(0,0,0,0). If any link
          // in the chain paints an image, the surface is not measurable from
          // computed colors alone, so record nothing rather than a ratio
          // against a guessed white page.
          let imageBacked = false;
          for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
            const bg = window.getComputedStyle(n).backgroundImage;
            if (bg && bg !== "none") { imageBacked = true; break; }
          }
          if (!imageBacked) {
          const chain = [];
          for (let n = el; n; n = n.parentElement) {
            const c = toRgba(window.getComputedStyle(n).backgroundColor);
            if (c && c.a > 0) chain.push(c);
            if (c && c.a >= 1) break;
          }
          let base = { r: 255, g: 255, b: 255, a: 1 };
          for (let i = chain.length - 1; i >= 0; i--) {
            const t = chain[i];
            base = {
              r: t.r * t.a + base.r * (1 - t.a),
              g: t.g * t.a + base.g * (1 - t.a),
              b: t.b * t.a + base.b * (1 - t.a),
              a: 1,
            };
          }
          const fa = toRgba(fg);
          if (fa && text.trim().length > 1) {
            const lum = (c) => {
              const [r, g, bb] = [c.r, c.g, c.b].map((v) => {
                const s = v / 255;
                return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
              });
              return 0.2126 * r + 0.7152 * g + 0.0722 * bb;
            };
            const L1 = lum(fa), L2 = lum(base);
            const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
            const cs = window.getComputedStyle(el);
            const size = parseFloat(cs.fontSize);
            const large = size >= 18 || (size >= 14 && parseInt(cs.fontWeight) >= 700);
            const min = large ? 3 : 4.5;
            // Skip fully transparent text (hidden by design).
            if (ratio < min && fa.a > 0.5) {
              out.lowContrast.push({
                text: text.slice(0, 40),
                ratio: Math.round(ratio * 100) / 100,
                need: min,
                size: Math.round(size),
              });
            }
          }
          }
        }

        // Interactive targets smaller than 24x24 are hard to hit (WCAG 2.5.8).
        // Skip links (.skip-link or an Astryx skip target) are deliberately
        // 1x1 until focused and clip-path: inset(50%); measuring them while
        // unfocused reports a 1px target that does not exist in practice.
        const tag = el.tagName.toLowerCase();
        const isSkipLink =
          (el.getAttribute("href") || "").startsWith("#") &&
          /skip/i.test(el.textContent || "");
        if (!isSkipLink && (tag === "button" || tag === "a" || tag === "input" || tag === "select")) {
          const r = el.getBoundingClientRect();
          if (r.width < 24 || r.height < 24) {
            out.tinyTargets.push({
              tag,
              label: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30),
              w: Math.round(r.width),
              h: Math.round(r.height),
            });
          }
        }
      }

      out.visibleText = (document.body.innerText || "").slice(0, 400);
      return out;
    });

    report.views.push({ view, narrowOverflow, ...findings });
    const flag =
      findings.placeholderText.length || narrowOverflow ? "FAIL" :
      findings.lowContrast.length || findings.stuckSkeletons || findings.clipped.length ? "warn" : "ok  ";
    console.log(
      `[design] ${flag} ${view.padEnd(16)} contrast=${findings.lowContrast.length} clipped=${findings.clipped.length} ` +
        `skeleton=${findings.stuckSkeletons} tiny=${findings.tinyTargets.length} placeholder=${findings.placeholderText.length}` +
        (narrowOverflow ? " NARROW-OVERFLOW" : ""),
    );
  }

  await browser.close();
  fs.writeFileSync(path.join(opts.out, "report.json"), JSON.stringify(report, null, 2), "utf8");
  console.log(`[design] report -> ${path.join(opts.out, "report.json")}`);

  // A report with no views means the first-run gate was never cleared, not
  // that every panel is clean. Exiting 0 there made three separate audit runs
  // look green while measuring nothing at all.
  if (report.views.length === 0) {
    console.error(
      "[design] FAIL: measured 0 views. The first-run gate was not cleared, so this " +
        "report says nothing about the UI.",
    );
    process.exitCode = 1;
    return;
  }
  console.log(`[design] measured ${report.views.length} views`);
}

main().catch((e) => {
  console.error("[design] fatal:", e);
  process.exit(2);
});

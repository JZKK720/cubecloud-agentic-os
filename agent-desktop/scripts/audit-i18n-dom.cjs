#!/usr/bin/env node
/**
 * i18n DOM audit — finds English prose that survives in a Chinese panel.
 *
 * Key coverage (check-i18n-coverage.cjs) compares the locale bundles
 * against each other; the hardcoded-text audit (audit-hardcoded-text.cjs)
 * compares the JSX against the locale bundles. Neither looks at what the
 * browser actually renders, so a third class slips through: copy that is
 * routed through t() but whose key resolves to English at runtime — a
 * `defaultValue` fallback, a key that only exists in the English bundle,
 * or a namespace that is not registered for the active language.
 *
 * This audit drives the real renderer in a real browser, walks every
 * screen, and reports any visible text node that reads as English prose
 * while the app is running in a non-English locale.
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-i18n-dom.cjs --url http://127.0.0.1:6770 \
 *     --lang zh-CN [--views home,chat,...] [--json]
 *
 * Exit codes:
 *   0 — no English prose in the target locale
 *   1 — English prose found
 *   2 — the audit could not run
 */

const fs = require("fs");


const opts = {
  url: "http://127.0.0.1:6770",
  lang: "zh-CN",
  views: null,
  json: false,
  locale: null,
  out: null,
};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === "--url") opts.url = process.argv[++i];
  else if (a === "--lang") opts.lang = process.argv[++i];
  else if (a === "--views") opts.views = process.argv[++i].split(",");
  else if (a === "--locale") opts.locale = process.argv[++i];
  else if (a === "--out") opts.out = process.argv[++i];
  else if (a === "--json") opts.json = true;
}

// ── English-prose heuristic ─────────────────────────────────────────────
// A visible string is "English prose" when it contains at least two
// space-separated Latin words. Numbers, identifiers, URLs, file paths,
// single product names and code fragments are not prose.
const CJK = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/;
const LATIN_WORD = /[A-Za-z][A-Za-z'’-]*/g;

function isEnglishProse(text) {
  const t = text.trim();
  if (!t) return false;
  if (t.length < 4) return false;
  // Any CJK at all means it is localised.
  if (CJK.test(t)) return false;
  // A path, URL, command, or identifier-ish token is not prose.
  if (/^(https?:\/\/|[\w.-]+\/[\w./-]+|[\w.-]+\.(ts|tsx|js|json|md|ya?ml|py|sh|txt|css|html?)$)/i.test(t))
    return false;
  // Code-ish: camelCase/snake_case/PascalCase identifiers, or a call.
  if (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/.test(t)) return false;
  if (/^[\w$]+\(.*\)$/.test(t)) return false;
  // Pure punctuation, digits, or units.
  if (!/[A-Za-z]{2}/.test(t)) return false;
  const words = t.match(LATIN_WORD);
  if (!words || words.length < 2) return false;
  // A lone product name is not prose ("Hermes", "OpenViking").
  if (words.length === 2 && words.every((w) => /^[A-Z]/.test(w))) return false;
  // Two words where one is a known product token is not prose
  // ("Laya (decision engine)" is handled by the paren rule below).
  return true;
}

const PROSE_EXCEPTIONS = [
  /^AI$/i,
  /^MCP$/i,
  /^HTTP$/i,
  /^JSON$/i,
  /^REST$/i,
  /^GraphQL$/i,
  /^WebSocket$/i,
  /^OK$/i,
  /^Git$/i,
  /^Copilot$/i,
  /^Electron$/i,
  /^Node\.js$/i,
  /^TypeScript$/i,
  /^Python$/i,
  /^SHA-?\d*$/i,
  /^v\d+(\.\d+)*$/i,
];

function isException(text) {
  return PROSE_EXCEPTIONS.some((re) => re.test(text.trim()));
}


async function main() {
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch {
    console.error("[i18n-dom] playwright is not installed in agent-desktop");
    process.exit(2);
  }

  const { VIEWS, openView, maybeWalkFirstRunGate } = require("./lib-audit-nav.cjs");
  const views = opts.views && opts.views.length ? opts.views : ["home", ...VIEWS];

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: opts.locale || "zh-CN",
  });
  const page = await context.newPage();

  const consoleErrors = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });

  try {
    await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(1500);

    // Force the locale. The shell reads it from settings; set it before
    // the app boots if possible, otherwise use the in-app switch.
    await page.evaluate((lang) => {
      const k = "cubecloud.locale";
      try {
        localStorage.setItem(k, JSON.stringify(lang));
        localStorage.setItem("cubecloud.language", lang);
      } catch {
        /* ignore */
      }
    }, opts.lang);
    await page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(2000);

    const gate = await maybeWalkFirstRunGate(page);
    console.log(`[i18n-dom] first-run gate: ${gate}`);
    await page.waitForTimeout(800);

    const findings = [];

    for (const view of views) {
      try {
        await openView(page, view);
        await page.waitForTimeout(1200);
      } catch (e) {
        console.log(`[i18n-dom] skip view "${view}": ${e.message}`);
        continue;
      }

      const texts = await page.evaluate(
        ({ exceptions }) => {
          const out = [];
          const walker = document.createTreeWalker(
            document.body,
            NodeFilter.SHOW_TEXT,
          );
          const exRe = new RegExp(
            "^(" +
              exceptions
                .map((e) => e.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
                .join("|") +
              ")$",
            "i",
          );
          while (walker.nextNode()) {
            const node = walker.currentNode;
            const el = node.parentElement;
            if (!el) continue;
            const tag = el.tagName;
            if (
              tag === "CODE" ||
              tag === "PRE" ||
              tag === "SCRIPT" ||
              tag === "STYLE" ||
              tag === "TEXTAREA" ||
              tag === "INPUT" ||
              tag === "OPTION"
            )
              continue;
            // Hidden elements do not reach the user.
            const style = getComputedStyle(el);
            if (
              style.display === "none" ||
              style.visibility === "hidden" ||
              Number(style.opacity) === 0
            )
              continue;
            // `display: none` on an ancestor does not propagate into the
            // descendant's own computed style, so the check above misses
            // text inside a pane the shell has parked. checkVisibility()
            // walks the whole ancestor chain.
            if (typeof el.checkVisibility === "function") {
              if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
                continue;
            } else if (!el.offsetParent && style.position !== "fixed") {
              continue;
            }
            const text = (node.textContent || "").replace(/\s+/g, " ").trim();
            if (!text) continue;
            out.push({
              text,
              tag,
              cls: el.className && el.className.toString().slice(0, 60),
              // The shell keeps every visited pane mounted and hides the
              // inactive ones, so the visible pane is the one that carries
              // the copy. Attribute by the nearest visible ancestor pane.
              pane: (() => {
                let p = el.closest("[data-pane]");
                if (p) {
                  const ps = getComputedStyle(p);
                  if (ps.display !== "none" && ps.visibility !== "hidden") {
                    return p.getAttribute("data-pane") || "";
                  }
                }
                // Fall back to the first pane whose own computed style is
                // visible (the pane wrapper may use opacity/transform).
                for (const cand of document.querySelectorAll("[data-pane]")) {
                  const cs = getComputedStyle(cand);
                  if (cs.display !== "none" && cs.visibility !== "hidden") {
                    return cand.getAttribute("data-pane") || "";
                  }
                }
                return "";
              })(),
            });
          }
          return out;
        },
        { exceptions: PROSE_EXCEPTIONS.map((r) => r.source) },
      );

      for (const t of texts) {
        if (!isEnglishProse(t.text)) continue;
        if (isException(t.text)) continue;
        findings.push({ view: t.pane || view, requestedView: view, ...t });
      }
    }

    if (opts.json) {
      const payload = JSON.stringify(findings, null, 1);
      if (opts.out) {
        fs.writeFileSync(opts.out, payload, "utf8");
        console.log(
          `[i18n-dom] wrote ${findings.length} findings to ${opts.out}`,
        );
      } else {
        console.log(payload);
      }
      await browser.close();
      process.exit(findings.length ? 1 : 0);
    }

    const byView = new Map();
    for (const f of findings) {
      if (!byView.has(f.view)) byView.set(f.view, []);
      byView.get(f.view).push(f);
    }

    console.log(
      `\n[i18n-dom] English prose visible in ${opts.lang}: ${findings.length}`,
    );
    for (const [view, list] of byView) {
      console.log(`\n  ${view} (${list.length})`);
      for (const f of list) {
        console.log(`    [${f.tag}.${f.cls || ""}] ${f.text.slice(0, 90)}`);
      }
    }
    if (consoleErrors.length) {
      console.log(`\n[i18n-dom] console errors: ${consoleErrors.length}`);
      for (const e of consoleErrors.slice(0, 5)) console.log(`    ${e.slice(0, 140)}`);
    }

    await browser.close();
    process.exit(findings.length ? 1 : 0);
  } catch (e) {
    console.error(`[i18n-dom] FAIL: ${e.message}`);
    try {
      await browser.close();
    } catch {
      /* ignore */
    }
    process.exit(2);
  }
}

main();

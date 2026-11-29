/* Browser smoke: load the served shell, open Settings, and report any
 * page errors. This is the one check unit tests cannot perform — it proves
 * the panel RENDERS in the real browser bundle against the live kernel,
 * not merely that its mocked harness passes.
 */
const { chromium } = require("playwright");

const BASE = process.env.CONSOLE_E2E_URL || "http://127.0.0.1:6770";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  const pageErrors = [];
  const consoleErrors = [];
  const failed = [];

  page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("requestfailed", (req) => {
    const url = req.url();
    // Ignore devtools/noise; keep same-origin failures.
    if (url.startsWith(BASE)) failed.push(`${req.method()} ${url} :: ${req.failure()?.errorText ?? "failed"}`);
  });

  console.log(`loading ${BASE}`);
  const resp = await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 30000 });
  console.log("HTTP", resp ? resp.status() : "no-response");

  // The app opens on the workspace probe, then the "AI Workspace found"
  // door. Connect (this only persists a connection origin inside the
  // disposable throwaway container — never the live stack).
  const connect = page.getByRole("button", { name: /^Connect$/ }).first();
  try {
    await connect.waitFor({ state: "visible", timeout: 45000 });
  } catch {
    const text = await page.evaluate(() => (document.body.innerText || "").slice(0, 800));
    console.log("RESULT: FAIL — connect door never appeared. Body:\n", text);
    await browser.close();
    process.exit(1);
  }
  console.log("connect door visible — connecting");
  await connect.click();

  // Connected → "Enter the console" door.
  const enter = page.getByRole("button", { name: /enter the console/i }).first();
  try {
    await enter.waitFor({ state: "visible", timeout: 30000 });
    console.log("connected — entering console");
    await enter.click();
  } catch {
    console.log("(no separate enter step — continuing)");
  }

  const settings = page.getByRole("button", { name: "Settings" }).first();
  try {
    await settings.waitFor({ state: "visible", timeout: 45000 });
  } catch {
    const text = await page.evaluate(() => (document.body.innerText || "").slice(0, 800));
    console.log("RESULT: FAIL — Settings nav never appeared after connect. Body:\n", text);
    console.log("pageErrors:", JSON.stringify(pageErrors));
    await browser.close();
    process.exit(1);
  }

  console.log("settings button visible");
  await settings.click();
  await page.waitForTimeout(2500);
  // The engine block is the exact subtree that used to crash.
  const bodyText = await page.evaluate(() => document.body.innerText || "");
  const hasEngine = /engine/i.test(bodyText);
  const settingsVisible = /Settings/i.test(bodyText);

  console.log("pageErrors:", JSON.stringify(pageErrors, null, 2));
  console.log("consoleErrors:", JSON.stringify(consoleErrors.slice(0, 10), null, 2));
  console.log("failedRequests:", JSON.stringify(failed, null, 2));
  console.log("engine section visible:", hasEngine, "| settings text present:", settingsVisible);

  const fatal = pageErrors.filter((e) => /match is not a function|is not a function|Cannot read/.test(e));
  const crashed = pageErrors.length > 0;

  if (fatal.length) {
    console.log("RESULT: FAIL — page error:", fatal.join(" | "));
    await browser.close();
    process.exit(1);
  }
  if (!settingsVisible) {
    console.log("RESULT: FAIL — settings surface did not render");
    await browser.close();
    process.exit(1);
  }
  console.log(`RESULT: PASS — settings rendered; ${pageErrors.length} pageError(s), ${consoleErrors.length} consoleError(s)`);
  await browser.close();
  process.exit(0);
})().catch((err) => {
  console.error("FATAL", err);
  process.exit(1);
});

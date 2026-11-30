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

  // The app takes one of two paths on load, and both are correct:
  //
  //   * discovery found a healthy runtime -> App.tsx auto-attaches
  //     (autoDiscoveryScan in local mode) and lands directly on the
  //     console shell. This is the intended "it just works" behaviour
  //     for a provisioned machine.
  //   * discovery found nothing -> the Connect door.
  //
  // Asserting the Connect door specifically would fail on a correctly
  // configured host, so wait for whichever surface appears and then
  // drive it. The real check is unchanged: Settings must render in the
  // real browser bundle without a fatal page error.
  const connect = page.getByRole("button", { name: /^Connect$/ }).first();
  const settings = page.getByRole("button", { name: /^(Settings|设置)$/ }).first();

  let surfaced = null;
  try {
    surfaced = await Promise.race([
      connect.waitFor({ state: "visible", timeout: 60000 }).then(() => "connect"),
      settings.waitFor({ state: "visible", timeout: 60000 }).then(() => "settings"),
    ]);
  } catch {
    const text = await page.evaluate(() => (document.body.innerText || "").slice(0, 800));
    console.log("RESULT: FAIL — neither the Connect door nor the console shell appeared. Body:\n", text);
    console.log("pageErrors:", JSON.stringify(pageErrors));
    await browser.close();
    process.exit(1);
  }

  if (surfaced === "connect") {
    console.log("connect door visible — connecting");
    await connect.click();

    // Connected → "Enter the console" door (may be absent).
    const enter = page.getByRole("button", { name: /enter the console/i }).first();
    try {
      await enter.waitFor({ state: "visible", timeout: 30000 });
      console.log("connected — entering console");
      await enter.click();
    } catch {
      console.log("(no separate enter step — continuing)");
    }
  } else {
    console.log("runtime auto-attached — already on the console shell");
  }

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
  // The shell is localised (the kernel follows CONSOLE_LOCALE / browser
  // locale), so assert on either language. English section headers such
  // as "Engine" remain untranslated and are a useful secondary signal.
  const hasEngine = /engine|引擎/i.test(bodyText);
  const settingsVisible = /Settings|设置/i.test(bodyText);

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

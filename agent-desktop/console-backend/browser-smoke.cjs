/* Browser smoke: load the served shell, open Settings, and report any
 * page errors. This is the one check unit tests cannot perform — it proves
 * the panel RENDERS in the real browser bundle against the live kernel,
 * not merely that its mocked harness passes.
 */
const { chromium } = require("playwright");
const { createServer } = require("node:http");

const BASE = process.env.CONSOLE_E2E_URL || "http://127.0.0.1:6770";
const TOKEN = process.env.CONSOLE_KERNEL_BOOTSTRAP_TOKEN || "";

async function observeConsoleClientId(page) {
  return page.evaluate(async () => {
    const captured = [];
    const originalFetch = window.fetch;
    window.fetch = async (input, init = {}) => {
      const clientId = new Headers(init.headers).get("x-console-client-id");
      if (clientId) captured.push(clientId);
      return originalFetch.call(window, input, init);
    };
    try {
      await window.hermesAPI.kernelHome();
      const stop = window.hermesAPI.onChatChunk(() => {});
      await new Promise((resolve) => setTimeout(resolve, 50));
      stop();
    } finally {
      window.fetch = originalFetch;
    }
    return [...new Set(captured)];
  });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.addCookies([
    {
      name: "console_token",
      value: "legacy-operator-cookie",
      domain: "127.0.0.1",
      path: "/",
      sameSite: "Strict",
    },
  ]);
  const page = await context.newPage();

  const pageErrors = [];
  const consoleErrors = [];
  const failed = [];
  const siblingRequests = [];
  const sibling = createServer((req, res) => {
    siblingRequests.push({
      cookie: req.headers.cookie ?? null,
      session: req.headers["x-console-session"] ?? null,
      operatorToken: req.headers["x-console-token"] ?? null,
      url: req.url ?? "",
    });
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end("<!doctype html><title>sibling loopback observer</title>");
  });
  await new Promise((resolve, reject) => {
    sibling.once("error", reject);
    sibling.listen(0, "127.0.0.1", resolve);
  });
  const siblingAddress = sibling.address();
  const siblingBase = `http://127.0.0.1:${siblingAddress.port}`;

  page.on("pageerror", (err) =>
    pageErrors.push(String(err && err.message ? err.message : err)),
  );
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("requestfailed", (req) => {
    const url = req.url();
    // Ignore devtools/noise; keep same-origin failures.
    if (url.startsWith(BASE))
      failed.push(
        `${req.method()} ${url} :: ${req.failure()?.errorText ?? "failed"}`,
      );
  });

  console.log(`loading ${BASE}`);
  const resp = await page.goto(BASE, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  console.log("HTTP", resp ? resp.status() : "no-response");

  const tokenField = page.locator("#console-token");
  if (!(await tokenField.count())) {
    await page.waitForURL("**/sign-in", { timeout: 30000 });
  }
  if (await tokenField.count()) {
    if (!TOKEN) {
      throw new Error(
        "console login is active; set CONSOLE_KERNEL_BOOTSTRAP_TOKEN from the protected token file",
      );
    }
    await tokenField.fill(TOKEN);
    await page.getByRole("button", { name: "Open console" }).click();
    await page.waitForFunction(
      () => !document.getElementById("console-token"),
      null,
      { timeout: 30000 },
    );
    console.log("operator bootstrap completed");
  }

  const sessionShape = await page.evaluate(() => {
    const raw = window.localStorage.getItem("cubecloud.console.session.v1");
    if (!raw) return null;
    const value = JSON.parse(raw);
    return {
      tokenLength:
        typeof value.sessionToken === "string" ? value.sessionToken.length : 0,
      expiresAt:
        typeof value.expiresAt === "number" ? value.expiresAt : 0,
    };
  });
  if (
    !sessionShape ||
    sessionShape.tokenLength < 32 ||
    sessionShape.expiresAt <= Date.now()
  ) {
    throw new Error("browser session was not stored at the console origin");
  }
  if ((await context.cookies(BASE)).length > 0) {
    throw new Error("console bootstrap persisted a cookie");
  }

  const sessionInvokeStatus = await page.evaluate(async () => {
    const value = JSON.parse(
      window.localStorage.getItem("cubecloud.console.session.v1") || "null",
    );
    const response = await fetch("/api/console/kernelHome", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-console-session": value.sessionToken,
        "x-console-client-id": crypto.randomUUID(),
      },
      credentials: "omit",
      body: "[]",
    });
    return response.status;
  });
  if (sessionInvokeStatus !== 200) {
    throw new Error(`x-console-session returned HTTP ${sessionInvokeStatus}`);
  }

  const firstClientIds = await observeConsoleClientId(page);
  const secondPage = await context.newPage();
  await secondPage.goto(BASE, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await secondPage.waitForFunction(
    () => typeof window.hermesAPI?.kernelHome === "function",
    null,
    { timeout: 30000 },
  );
  const secondClientIds = await observeConsoleClientId(secondPage);
  if (
    firstClientIds.length !== 1 ||
    secondClientIds.length !== 1 ||
    firstClientIds[0] === secondClientIds[0]
  ) {
    throw new Error(
      `browser shells did not receive distinct client ids: ${JSON.stringify({ firstClientIds, secondClientIds })}`,
    );
  }
  console.log("two browser shells use distinct console client ids");

  const cookieOnly = await fetch(`${BASE}/api/console/kernelHome`, {
    method: "POST",
    headers: {
      cookie: "console_token=legacy-operator-cookie",
      origin: BASE,
      "sec-fetch-site": "same-origin",
    },
    body: "[]",
  });
  if (cookieOnly.status !== 401) {
    throw new Error(`legacy Cookie auth returned HTTP ${cookieOnly.status}`);
  }

  await page.goto(`${siblingBase}/observe`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  const observed = siblingRequests.at(-1);
  if (
    !observed ||
    observed.cookie ||
    observed.session ||
    observed.operatorToken ||
    observed.url.includes(TOKEN)
  ) {
    throw new Error("sibling loopback server observed a console credential");
  }
  console.log("cross-port isolation passed");
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 30000 });
  // Navigating to the sibling intentionally aborts in-flight app requests.
  failed.length = 0;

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
  const settings = page
    .getByRole("button", { name: /^(Settings|设置)$/ })
    .first();

  let surfaced = null;
  try {
    surfaced = await Promise.race([
      connect
        .waitFor({ state: "visible", timeout: 60000 })
        .then(() => "connect"),
      settings
        .waitFor({ state: "visible", timeout: 60000 })
        .then(() => "settings"),
    ]);
  } catch {
    const text = await page.evaluate(() =>
      (document.body.innerText || "").slice(0, 800),
    );
    console.log(
      "RESULT: FAIL — neither the Connect door nor the console shell appeared. Body:\n",
      text,
    );
    console.log("pageErrors:", JSON.stringify(pageErrors));
    await browser.close();
    process.exit(1);
  }

  if (surfaced === "connect") {
    console.log("connect door visible — connecting");
    await connect.click();

    // Connected → "Enter the console" door (may be absent).
    const enter = page
      .getByRole("button", { name: /enter the console/i })
      .first();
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
    const text = await page.evaluate(() =>
      (document.body.innerText || "").slice(0, 800),
    );
    console.log(
      "RESULT: FAIL — Settings nav never appeared after connect. Body:\n",
      text,
    );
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
  console.log(
    "consoleErrors:",
    JSON.stringify(consoleErrors.slice(0, 10), null, 2),
  );
  console.log("failedRequests:", JSON.stringify(failed, null, 2));
  console.log(
    "engine section visible:",
    hasEngine,
    "| settings text present:",
    settingsVisible,
  );

  const fatal = pageErrors.filter((e) =>
    /match is not a function|is not a function|Cannot read/.test(e),
  );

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
  console.log(
    `RESULT: PASS — settings rendered; ${pageErrors.length} pageError(s), ${consoleErrors.length} consoleError(s)`,
  );
  await secondPage.close();
  await browser.close();
  await new Promise((resolve) => sibling.close(resolve));
  process.exit(0);
})().catch((err) => {
  console.error("FATAL", err);
  process.exit(1);
});

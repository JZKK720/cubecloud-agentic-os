// V2.10.43a regression test for the V2.10.42 asar-bundling bug.
//
// The V2.10.42 release shipped with a broken asar: when electron-builder
// was invoked from the monorepo root, it walked up the directory tree
// looking for package.json, found the monorepo root's package.json
// instead of agent-desktop's, and bundled the wrong tree. The
// resulting asar had 24,794 entries (mostly node_modules and monorepo
// docs), the renderer's index.html was actually a stray highlight.js
// LICENSE file, and the main process entry was a license boilerplate
// at the wrong path. Users who installed v0.6.0 saw a blank window.
//
// This test is the regression net. It assumes a fresh build has been
// run with `npm run build:unpack` (which now passes --project . to
// electron-builder). It inspects the resulting asar and asserts the
// critical files have real content.
//
// The test is skipped if no asar is present, so it's safe to leave
// enabled in CI —the slow part is the build, not the verification.
//
// To run after a build:
//   npm run build:unpack && npm run verify:bundle

import { describe, expect, it, beforeAll } from "vitest";
import { existsSync, statSync, readFileSync } from "fs";
import { join } from "path";
import * as asar from "asar";

// Resolve the asar path. The test runs from agent-desktop/,
// so dist/win-unpacked/resources/app.asar is the right path.
const ASAR_PATH = join(process.cwd(), "dist", "win-unpacked", "resources", "app.asar");

// The version this tree is about to ship. Bound from the package.json the
// release job builds from, so "the asar is stale" is a hard failure rather
// than something a human has to notice. Without this, a leftover asar from an
// older build satisfied every assertion below and the gate passed on content
// that was never going to be published.
const SOURCE_VERSION: string = JSON.parse(
  readFileSync(join(process.cwd(), "package.json"), "utf-8"),
).version as string;

// A stale `dist/` is not a failure of this tree.
//
// The assert that reads the asar version cannot be satisfied without a full
// electron-builder packaging run. When the suite runs on a checkout with an OLD
// dist/ (or none), that assertion says nothing useful about the code under
// review. The release job packages immediately before running this test under
// REQUIRE_RELEASE_BUNDLE=1, and that is the only place the asar is authoritative.
//
// Set REQUIRE_RELEASE_BUNDLE=1 (as release.yml does) to require the asar and
// make staleness a hard failure. A default run therefore does not silently
// claim "the bundle is verified": with no asar the whole block reports as
// skipped, which is visible in the summary.
const REQUIRE_ASAR = process.env.REQUIRE_RELEASE_BUNDLE === "1";
const hasAsar = existsSync(ASAR_PATH);
const missingAsarMessage = `No asar found at ${ASAR_PATH}. Run 'npm run build:unpack' first.`;

describe.skipIf(!hasAsar)("release bundle integrity (V2.10.43a regression)", () => {
  let list: string[];
  let topLevel: string[];
  let normalised: string[];

  beforeAll(() => {
    list = asar.listPackage(ASAR_PATH);
    // asar.listPackage returns backslash-separated paths on Windows;
    // normalise to forward slashes and strip any leading slash.
    normalised = list.map((p) => p.replace(/\\/g, "/").replace(/^\/+/, ""));
    topLevel = [...new Set(normalised.map((p) => p.split("/")[0]))].sort();
  });

  it("asar is not stale — it was built from the version in this tree", () => {
    // Guards the whole file: every other assertion describes *a* build, not
    // necessarily the one about to ship. A 2.10.86 asar sitting in dist/
    // passed this suite while 2.10.90 was being released.
    const raw = asar.extractFile(ASAR_PATH, "package.json").toString("utf-8");
    const pkg = JSON.parse(raw);
    expect(pkg.version).toBe(SOURCE_VERSION);
  });

  it("asar carries the current brand assets, not a previous wordmark", () => {
    // The rename replaced a single cubecloud-wordmark.svg with themed
    // on-dark/on-light variants. If the asar still holds the old single
    // wordmark, the packaged app is showing the pre-rename artwork.
    const hasOnDark = normalised.some((p) => /cubecloud-wordmark-on-dark.*\.svg$/i.test(p));
    const hasOnLight = normalised.some((p) => /cubecloud-wordmark-on-light.*\.svg$/i.test(p));
    expect(hasOnDark).toBe(true);
    expect(hasOnLight).toBe(true);

    const legacy = normalised.filter((p) => /cubecloud-wordmark-[A-Za-z0-9_-]+\.svg$/i.test(p) && !/-on-(dark|light)/i.test(p));
    expect(legacy, `stale wordmark(s) in asar: ${legacy.join(", ")}`).toEqual([]);
  });

  it("asar has the inner app's package.json (not the monorepo root's)", () => {
    const raw = asar.extractFile(ASAR_PATH, "package.json").toString("utf-8");
    expect(() => JSON.parse(raw)).not.toThrow();
    const pkg = JSON.parse(raw);
    // Inner package.json has main: ./out/main/index.js. The monorepo
    // root's package.json does NOT have this field —it has a workspaces
    // declaration instead. This is the load-bearing difference.
    expect(pkg.main).toBe("./out/main/index.js");
    expect(pkg.name).toBeTruthy();
    expect(pkg.version).toBeTruthy();
  });

  it("asar has the build output (out/main, out/preload, out/renderer)", () => {
    expect(list).toContain("\\out\\main\\index.js");
    expect(list).toContain("\\out\\preload\\index.js");
    expect(list).toContain("\\out\\renderer\\index.html");
  });

  it("out/main/index.js is real bundled main code (not a license file)", () => {
    // The V2.10.42 broken asar had highlight.js LICENSE content at this
    // path because the wrong package.json was used as the app package.
    // Real main code is 100s of KB and references Electron APIs.
    const main = asar.extractFile(ASAR_PATH, "out\\main\\index.js").toString("utf-8");
    expect(main.length).toBeGreaterThan(100_000);
    expect(main).toContain("BrowserWindow");
    expect(main).toContain("createWindow");
    expect(main).toContain("whenReady");
    // The broken asar had this as the FIRST line of a license file:
    //   "re, and to permit persons to whom the Software is"
    // Real main code does NOT start with a license tail.
    expect(main.startsWith("re, and to permit persons")).toBe(false);
  });

  it("out/preload/index.js is real preload code with contextBridge", () => {
    const pre = asar.extractFile(ASAR_PATH, "out\\preload\\index.js").toString("utf-8");
    expect(pre.length).toBeGreaterThan(5_000);
    expect(pre).toContain("contextBridge");
  });

  it("out/renderer/index.html is real HTML (not a stray node_modules file)", () => {
    // The V2.10.42 broken asar had a highlight.js source file at this
    // path. Real index.html starts with <!doctype html>.
    const html = asar.extractFile(ASAR_PATH, "out\\renderer\\index.html").toString("utf-8");
    expect(/^<!doctype/i.test(html)).toBe(true);
    expect(html).toContain('id="root"');
    expect(html).toContain("<script");
    // Spot-check that there's a CSP —the real index.html has one.
    expect(html.toLowerCase()).toContain("content-security-policy");
  });

  it("asar is reasonably sized (under 2 GB —sanity bound)", () => {
    const size = statSync(ASAR_PATH).size;
    expect(size).toBeGreaterThan(100_000_000); // at least 100 MB
    expect(size).toBeLessThan(2_000_000_000); // less than 2 GB
  });

  it("asar top-level is bounded (under 50 entries —sanity bound)", () => {
    // The V2.10.42 broken asar had 28 top-level entries including
    // .agents/, .claude/, docs/, etc. that are real inner copies, so
    // 28 is a reasonable upper bound for the clean asar too. But the
    // CRITICAL difference is what the package.json and the build
    // output look like (the other tests), not the top-level count.
    expect(topLevel.length).toBeLessThan(50);
  });
});

// Runs whether or not an asar exists, so "expected an asar, found none" is a
// red result rather than vitest's green "all tests skipped".
it.runIf(REQUIRE_ASAR)("release bundle is present when one is required", () => {
  expect(hasAsar, missingAsarMessage).toBe(true);
});

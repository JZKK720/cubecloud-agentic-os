import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { storeConsoleKernelToken } from "../console-backend/console-auth";

const scratchHomes: string[] = [];
const generatedTokenDirs: string[] = [];

function scratchHome(): string {
  const home = mkdtempSync(join(__dirname, ".console-token-home-"));
  scratchHomes.push(home);
  return home;
}

function testPort(): number {
  return 30_000 + (process.pid % 10_000);
}

function trackedTokenPath(
  home: string,
  token: string,
  port = testPort(),
  env?: NodeJS.ProcessEnv,
): string {
  const tokenPath =
    env === undefined
      ? storeConsoleKernelToken(home, token, port)
      : storeConsoleKernelToken(home, token, port, env);
  generatedTokenDirs.push(dirname(tokenPath));
  return tokenPath;
}

function isPathInside(parent: string, child: string): boolean {
  const childRelative = relative(parent, child);
  return (
    childRelative === "" ||
    (!isAbsolute(childRelative) &&
      childRelative !== ".." &&
      !childRelative.startsWith(`..${sep}`))
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const home of scratchHomes.splice(0)) {
    rmSync(home, { recursive: true, force: true });
  }
  for (const tokenDir of generatedTokenDirs.splice(0).reverse()) {
    rmSync(tokenDir, { recursive: true, force: true });
  }
});

describe("console kernel token storage", () => {
  it("stores the default token outside HERMES_HOME in the console temp tree", () => {
    const home = scratchHome();
    const port = testPort();

    const tokenPath = trackedTokenPath(
      home,
      "configured-token-value",
      port,
      {},
    );

    expect(tokenPath).toBe(
      join(tmpdir(), "cubecloud-console", String(port), "operator-token"),
    );
    expect(isPathInside(home, tokenPath)).toBe(false);
    if (process.platform !== "win32") {
      expect(statSync(dirname(dirname(tokenPath))).mode & 0o777).toBe(0o700);
      expect(statSync(dirname(tokenPath)).mode & 0o777).toBe(0o700);
      expect(statSync(tokenPath).mode & 0o777).toBe(0o600);
    }
    expect(readFileSync(tokenPath, "utf8")).toBe("configured-token-value");
  });

  it("enforces private parent and token modes before and after replacement", () => {
    const home = scratchHome();
    const tokenRoot = join(home, "configured-token-root");
    const tokenPath = join(tokenRoot, "operator-token");
    mkdirSync(tokenRoot);
    writeFileSync(tokenPath, "old-token", "utf8");
    chmodSync(tokenRoot, 0o755);
    chmodSync(tokenPath, 0o644);

    expect(
      trackedTokenPath(home, "fresh-token", testPort(), {
        CONSOLE_KERNEL_TOKEN_FILE: tokenPath,
      }),
    ).toBe(tokenPath);

    if (process.platform !== "win32") {
      expect(statSync(tokenRoot).mode & 0o777).toBe(0o700);
      expect(statSync(tokenPath).mode & 0o777).toBe(0o600);
    }
    expect(readFileSync(tokenPath, "utf8")).toBe("fresh-token");
    expect(readdirSync(tokenRoot)).toEqual(["operator-token"]);
  });

  it("uses an absolute CONSOLE_KERNEL_TOKEN_FILE override", () => {
    const home = scratchHome();
    const overrideRoot = scratchHome();
    const tokenPath = join(overrideRoot, "private", "configured-token");
    vi.stubEnv("CONSOLE_KERNEL_TOKEN_FILE", tokenPath);

    expect(trackedTokenPath(home, "override-token", testPort())).toBe(
      tokenPath,
    );
    expect(readFileSync(tokenPath, "utf8")).toBe("override-token");
  });

  it("rejects a relative CONSOLE_KERNEL_TOKEN_FILE override", () => {
    const home = scratchHome();

    expect(() =>
      storeConsoleKernelToken(home, "configured-token", testPort(), {
        CONSOLE_KERNEL_TOKEN_FILE: "relative/operator-token",
      }),
    ).toThrow(/CONSOLE_KERNEL_TOKEN_FILE must be absolute/);
  });

  it("removes the exact legacy HERMES_HOME token after startup storage", () => {
    const home = scratchHome();
    const desktop = join(home, "desktop");
    const legacyPath = join(desktop, "console-kernel-token");
    mkdirSync(desktop);
    writeFileSync(legacyPath, "still-valid-old-token", {
      encoding: "utf8",
      mode: 0o600,
    });

    trackedTokenPath(home, "fresh-token", testPort(), {});

    expect(existsSync(legacyPath)).toBe(false);
  });

  it("refuses an unsafe legacy token directory", () => {
    const home = scratchHome();
    const desktop = join(home, "desktop");
    const legacyPath = join(desktop, "console-kernel-token");
    mkdirSync(desktop);
    mkdirSync(legacyPath);

    expect(() =>
      storeConsoleKernelToken(home, "fresh-token", testPort(), {}),
    ).toThrow(/legacy console kernel token path is not a regular file/);
    expect(existsSync(legacyPath)).toBe(true);
  });

  it.skipIf(process.platform === "win32")(
    "refuses a legacy token symlink without following it",
    () => {
      const home = scratchHome();
      const desktop = join(home, "desktop");
      const legacyPath = join(desktop, "console-kernel-token");
      const outside = join(scratchHome(), "outside-token");
      mkdirSync(desktop);
      writeFileSync(outside, "outside-secret", "utf8");
      symlinkSync(outside, legacyPath);

      expect(() =>
        storeConsoleKernelToken(home, "fresh-token", testPort(), {}),
      ).toThrow(/legacy console kernel token path is not a regular file/);
      expect(lstatSync(legacyPath).isSymbolicLink()).toBe(true);
      expect(readFileSync(outside, "utf8")).toBe("outside-secret");
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses a symlinked HERMES_HOME without touching its legacy token",
    () => {
      const actualHome = scratchHome();
      const desktop = join(actualHome, "desktop");
      const legacyPath = join(desktop, "console-kernel-token");
      const linkParent = scratchHome();
      const linkedHome = join(linkParent, "linked-home");
      mkdirSync(desktop);
      writeFileSync(legacyPath, "outside-secret", "utf8");
      symlinkSync(actualHome, linkedHome);

      expect(() =>
        storeConsoleKernelToken(linkedHome, "fresh-token", testPort(), {}),
      ).toThrow(/legacy console kernel token home is not a directory/);
      expect(readFileSync(legacyPath, "utf8")).toBe("outside-secret");
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses a symlinked destination without changing its target",
    () => {
      const home = scratchHome();
      const overrideRoot = scratchHome();
      const tokenPath = join(overrideRoot, "operator-token");
      const outside = join(scratchHome(), "outside-token");
      writeFileSync(outside, "outside-secret", "utf8");
      symlinkSync(outside, tokenPath);

      expect(() =>
        storeConsoleKernelToken(home, "fresh-token", testPort(), {
          CONSOLE_KERNEL_TOKEN_FILE: tokenPath,
        }),
      ).toThrow(/console kernel token path is not a regular file/);
      expect(readFileSync(outside, "utf8")).toBe("outside-secret");
    },
  );

  it("refuses a non-regular destination", () => {
    const home = scratchHome();
    const overrideRoot = scratchHome();
    const tokenPath = join(overrideRoot, "operator-token");
    mkdirSync(tokenPath);

    expect(() =>
      storeConsoleKernelToken(home, "fresh-token", testPort(), {
        CONSOLE_KERNEL_TOKEN_FILE: tokenPath,
      }),
    ).toThrow(/console kernel token path is not a regular file/);
  });

  it("starts with token storage and logs only the returned path", () => {
    const server = readFileSync(
      join(__dirname, "..", "console-backend", "server.ts"),
      "utf8",
    );

    expect(server).toContain(
      "storeConsoleKernelToken(HERMES_HOME, authToken, PORT)",
    );
    expect(server).toContain(
      "console operator token stored at ${authTokenPath}",
    );
    expect(server).not.toMatch(/console\.log\([^;]*\$\{authToken\}/s);
  });
});

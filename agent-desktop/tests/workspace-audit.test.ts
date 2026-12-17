import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  clampWorkspaceAuditLimit,
  createWorkspaceActionId,
  projectWorkspaceAuditRow,
  readWorkspaceAudit,
  recordWorkspaceAction,
  workspaceAuditList,
  workspaceAuditLockPath,
  workspaceAuditPath,
} from "../src/main/workspace-audit";

const TEST_HOME = join(process.cwd(), ".workspace-audit-test");
const SAFE_ACTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const AUDIT_CHILD_WRITER = String.raw`
  import { createServer } from "vite";

  const homeDir = process.env.WORKSPACE_AUDIT_HOME;
  const prefix = process.env.WORKSPACE_AUDIT_PREFIX;
  const count = Number(process.env.WORKSPACE_AUDIT_COUNT);
  const maxLines = Number(process.env.WORKSPACE_AUDIT_MAX_LINES);
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent",
  });
  try {
    const { recordWorkspaceAction } = await server.ssrLoadModule(
      "/src/main/workspace-audit.ts",
    );
    process.stdout.write("READY\n");
    await new Promise((resolve) => process.stdin.once("data", resolve));
    for (let index = 1; index <= count; index += 1) {
      await recordWorkspaceAction(
        {
          actionId: prefix + "-" + index,
          requestId: "request-" + prefix + "-" + index,
          action: "governance.resolve",
          scope: "workspace.governance.resolve",
          target: "session:" + prefix,
          result: "success",
        },
        { homeDir, maxLines },
      );
    }
    process.stdout.write("DONE\n");
  } finally {
    await server.close();
  }
`;

function auditAction(actionId: string): {
  actionId: string;
  requestId: string;
  actor: string;
  deploymentId: string;
  action: string;
  scope: string;
  target: string;
  result: "success";
} {
  return {
    actionId,
    requestId: `request-${actionId}`,
    actor: "local-operator",
    deploymentId: "cubecloud-agent-full",
    action: "governance.resolve",
    scope: "workspace.governance.resolve",
    target: "session:one",
    result: "success" as const,
  };
}

function auditLockPath(): string {
  return workspaceAuditLockPath(TEST_HOME);
}

function spawnAuditWriter(
  prefix: string,
  count: number,
  maxLines: number,
): {
  child: ChildProcessWithoutNullStreams;
  ready: Promise<void>;
  done: Promise<void>;
} {
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", AUDIT_CHILD_WRITER],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        WORKSPACE_AUDIT_HOME: TEST_HOME,
        WORKSPACE_AUDIT_PREFIX: prefix,
        WORKSPACE_AUDIT_COUNT: String(count),
        WORKSPACE_AUDIT_MAX_LINES: String(maxLines),
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  let readySettled = false;
  let readyResolve: () => void = () => undefined;
  let readyReject: (error: Error) => void = () => undefined;
  let doneResolve: () => void = () => undefined;
  let doneReject: (error: Error) => void = () => undefined;
  const ready = new Promise<void>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  const done = new Promise<void>((resolve, reject) => {
    doneResolve = resolve;
    doneReject = reject;
  });
  done.catch(() => undefined);

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
    if (!readySettled && stdout.includes("READY\n")) {
      readySettled = true;
      readyResolve();
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  child.once("error", (error) => {
    if (!readySettled) {
      readySettled = true;
      readyReject(error);
    }
    doneReject(error);
  });
  child.once("exit", (code, signal) => {
    const error =
      code === 0
        ? null
        : new Error(
            `audit child exited ${signal ? `from ${signal}` : `with code ${code}`}\n${stderr}`,
          );
    if (!readySettled) {
      readySettled = true;
      readyReject(
        error ?? new Error(`audit child exited before ready\n${stderr}`),
      );
    }
    if (error) doneReject(error);
    else doneResolve();
  });
  return { child, ready, done };
}

beforeEach(() => {
  rmSync(TEST_HOME, { recursive: true, force: true });
});

afterEach(() => {
  rmSync(TEST_HOME, { recursive: true, force: true });
});

describe("workspace action audit", () => {
  it("records action and request IDs without secret-like properties", async () => {
    const action = auditAction("action-1");

    await recordWorkspaceAction(
      {
        ...action,
        accessToken: "access-secret",
        apiKey: "api-secret",
        authorization: "Bearer auth-secret",
        metadata: {
          password: "password-secret",
          message: "sensitive message contents",
        },
        details: {
          nested: { refreshToken: "nested-token-secret" },
          note: "Authorization: header-token-secret",
        },
      } as never,
      { homeDir: TEST_HOME },
    );

    const [row] = await readWorkspaceAudit(1, { homeDir: TEST_HOME });
    expect(row).toMatchObject(action);
    expect(row).not.toHaveProperty("accessToken");
    expect(row).not.toHaveProperty("apiKey");
    expect(row).not.toHaveProperty("authorization");
    expect(row).not.toHaveProperty("metadata");
    expect(row).toHaveProperty("details.nested", {});
    expect(JSON.stringify(row)).not.toMatch(
      /secret|sensitive message contents/,
    );
  });

  it("rotates to the configured line cap and returns a bounded newest-first read", async () => {
    for (let index = 1; index <= 5; index += 1) {
      await recordWorkspaceAction(auditAction(`action-${index}`), {
        homeDir: TEST_HOME,
        maxLines: 3,
      });
    }

    const bounded = await readWorkspaceAudit(2, { homeDir: TEST_HOME });
    expect(bounded.map((row) => row.actionId)).toEqual([
      "action-5",
      "action-4",
    ]);

    const rotated = await readWorkspaceAudit(10, { homeDir: TEST_HOME });
    expect(rotated.map((row) => row.actionId)).toEqual([
      "action-5",
      "action-4",
      "action-3",
    ]);

    await recordWorkspaceAction(auditAction("action-6"), {
      homeDir: TEST_HOME,
      maxLines: 1,
    });
    expect(
      (await readWorkspaceAudit(2, { homeDir: TEST_HOME })).map(
        (row) => row.actionId,
      ),
    ).toEqual(["action-6"]);
  });

  it("serializes independent Node processes so every capped row survives", async () => {
    const countPerProcess = 20;
    const cap = countPerProcess * 2;
    const first = spawnAuditWriter("first", countPerProcess, cap);
    const second = spawnAuditWriter("second", countPerProcess, cap);

    await Promise.all([first.ready, second.ready]);
    first.child.stdin.end("go\n");
    second.child.stdin.end("go\n");
    await Promise.all([first.done, second.done]);

    const rows = await readWorkspaceAudit(cap, {
      homeDir: TEST_HOME,
      maxLines: cap,
    });
    const expectedIds = ["first", "second"].flatMap((prefix) =>
      Array.from(
        { length: countPerProcess },
        (_, index) => `${prefix}-${index + 1}`,
      ),
    );

    expect(rows).toHaveLength(cap);
    expect(new Set(rows.map((row) => row.actionId))).toEqual(
      new Set(expectedIds),
    );
    expect(
      readFileSync(workspaceAuditPath(TEST_HOME), "utf8").trim().split(/\r?\n/),
    ).toHaveLength(cap);
  });

  it("recovers a stale regular lock file", async () => {
    const lockPath = auditLockPath();
    mkdirSync(dirname(lockPath), { recursive: true });
    writeFileSync(lockPath, "stale\n", { mode: 0o600 });
    const staleTime = new Date(Date.now() - 2 * 60 * 1000);
    utimesSync(lockPath, staleTime, staleTime);

    await recordWorkspaceAction(auditAction("action-after-stale-lock"), {
      homeDir: TEST_HOME,
    });

    expect(
      (await readWorkspaceAudit(1, { homeDir: TEST_HOME })).map(
        (row) => row.actionId,
      ),
    ).toEqual(["action-after-stale-lock"]);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("fails closed after a bounded lock-contention timeout", async () => {
    const lockPath = auditLockPath();
    mkdirSync(dirname(lockPath), { recursive: true });
    writeFileSync(lockPath, "held\n", { mode: 0o600 });

    await expect(
      recordWorkspaceAction(auditAction("action-after-timeout"), {
        homeDir: TEST_HOME,
        lockTimeoutMs: 50,
      }),
    ).rejects.toThrow(/workspace audit lock timed out/i);

    expect(existsSync(workspaceAuditPath(TEST_HOME))).toBe(false);
    expect(existsSync(lockPath)).toBe(true);
  });

  it("releases its lock when the guarded write fails", async () => {
    mkdirSync(workspaceAuditPath(TEST_HOME), { recursive: true });

    await expect(
      recordWorkspaceAction(auditAction("action-guarded-failure"), {
        homeDir: TEST_HOME,
      }),
    ).rejects.toThrow("workspace audit write failed");

    expect(existsSync(auditLockPath())).toBe(false);
  });

  it("never follows or removes a lock symlink", async () => {
    const lockPath = auditLockPath();
    const targetDirectory = join(TEST_HOME, "lock-target");
    mkdirSync(dirname(lockPath), { recursive: true });
    mkdirSync(targetDirectory);
    symlinkSync(
      targetDirectory,
      lockPath,
      process.platform === "win32" ? "junction" : "dir",
    );

    await expect(
      recordWorkspaceAction(auditAction("action-through-lock-symlink"), {
        homeDir: TEST_HOME,
      }),
    ).rejects.toThrow(/workspace audit write failed/i);

    expect(existsSync(targetDirectory)).toBe(true);
    expect(lstatSync(lockPath).isSymbolicLink()).toBe(true);
  });

  it("generates distinct action IDs that are safe to send as a header", () => {
    const actionIds = Array.from({ length: 32 }, () =>
      createWorkspaceActionId(),
    );

    expect(new Set(actionIds).size).toBe(actionIds.length);
    for (const actionId of actionIds) {
      expect(actionId.length).toBeGreaterThan(0);
      expect(actionId.length).toBeLessThanOrEqual(128);
      expect(actionId).toMatch(SAFE_ACTION_ID);
    }
  });

  it("skips corrupt JSONL lines while returning bounded newest-first rows", async () => {
    await recordWorkspaceAction(auditAction("action-old"), {
      homeDir: TEST_HOME,
    });
    await recordWorkspaceAction(auditAction("action-new"), {
      homeDir: TEST_HOME,
    });
    appendFileSync(workspaceAuditPath(TEST_HOME), "{corrupt\n", "utf8");

    const rows = await readWorkspaceAudit(2, { homeDir: TEST_HOME });
    expect(rows.map((row) => row.actionId)).toEqual([
      "action-new",
      "action-old",
    ]);
  });

  it("rejects audit write failures explicitly", async () => {
    writeFileSync(TEST_HOME, "not a directory", "utf8");

    await expect(
      recordWorkspaceAction(auditAction("action-write-failure"), {
        homeDir: TEST_HOME,
      }),
    ).rejects.toThrow("workspace audit write failed");
  });

  it("clamps public audit list limits to the IPC contract", () => {
    expect(clampWorkspaceAuditLimit(-10)).toBe(1);
    expect(clampWorkspaceAuditLimit(0)).toBe(1);
    expect(clampWorkspaceAuditLimit(12.9)).toBe(12);
    expect(clampWorkspaceAuditLimit(900)).toBe(500);
    expect(clampWorkspaceAuditLimit(Number.NaN)).toBe(100);
  });

  it("projects an allowlisted public row without audit internals", () => {
    expect(
      projectWorkspaceAuditRow({
        ...auditAction("action-public"),
        timestamp: "2026-12-13T06:00:00.000Z",
        requestId: "request-public",
        accessToken: "secret",
        path: "C:\\private\\workspace-actions.jsonl",
        details: { authorization: "Bearer secret" },
      } as never),
    ).toEqual({
      timestamp: "2026-12-13T06:00:00.000Z",
      actionId: "action-public",
      requestId: "request-public",
      action: "governance.resolve",
      target: "session:one",
      result: "success",
    });
  });

  it("returns a stable public list result shape", async () => {
    const result = await workspaceAuditList(
      "C:\\private\\workspace-actions.jsonl" as never,
    );
    expect(Object.keys(result).sort()).toEqual(["error", "ok", "rows"]);
    expect(typeof result.ok).toBe("boolean");
    expect(Array.isArray(result.rows)).toBe(true);
    expect(
      result.error === null || typeof result.error === "string",
    ).toBe(true);
    expect(JSON.stringify(result)).not.toContain("workspace-actions.jsonl");
  });
});

// @vitest-environment node

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WORKSPACE_CONSOLE_SCOPES } from "../src/shared/workspace-scopes";

const TEST_HOME = mkdtempSync(
  join(process.cwd(), ".workspace-client-cross-process-"),
);
const ORIGINAL_HOME = process.env.HERMES_HOME;
process.env.HERMES_HOME = TEST_HOME;

const REFRESH_WORKER = String.raw`
  import { createServer } from "vite";

  const origin = process.env.WORKSPACE_REFRESH_ORIGIN;
  const label = process.env.WORKSPACE_REFRESH_LABEL;
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent",
  });
  try {
    const { refreshWorkspaceCredential } = await server.ssrLoadModule(
      "/src/main/workspace-client.ts",
    );
    process.stdout.write("READY\n");
    await new Promise((resolve) => process.stdin.once("data", resolve));
    const result = await refreshWorkspaceCredential(origin);
    process.stdout.write(
      "RESULT " +
        JSON.stringify({
          label,
          success: result.success,
          reason: result.reason ?? null,
          refreshToken: result.credential?.refreshToken ?? null,
        }) +
        "\n",
    );
  } catch (error) {
    process.stderr.write(String(error?.stack ?? error) + "\n");
    process.exitCode = 1;
  } finally {
    await server.close();
  }
`;

interface WorkerResult {
  label: string;
  success: boolean;
  reason: string | null;
  refreshToken: string | null;
}

let server: Server;
let origin = "";
const submittedRefreshTokens: string[] = [];
let activeRequests = 0;
let maxActiveRequests = 0;
let acceptedToken = "refresh-1";
let generation = 1;

function spawnRefreshWorker(
  label: string,
  workerOrigin = origin,
): {
  child: ChildProcessWithoutNullStreams;
  ready: Promise<void>;
  done: Promise<WorkerResult>;
} {
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", REFRESH_WORKER],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        HERMES_HOME: TEST_HOME,
        WORKSPACE_REFRESH_ORIGIN: workerOrigin,
        WORKSPACE_REFRESH_LABEL: label,
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  let readySettled = false;
  let resultSettled = false;
  let stdout = "";
  let stderr = "";
  let readyResolve: () => void = () => undefined;
  let readyReject: (error: Error) => void = () => undefined;
  let resultResolve: (result: WorkerResult) => void = () => undefined;
  let resultReject: (error: Error) => void = () => undefined;
  const ready = new Promise<void>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  const done = new Promise<WorkerResult>((resolve, reject) => {
    resultResolve = resolve;
    resultReject = reject;
  });
  const consume = (chunk: Buffer | string): void => {
    stdout += String(chunk);
    let newline = stdout.indexOf("\n");
    while (newline >= 0) {
      const line = stdout.slice(0, newline).trim();
      stdout = stdout.slice(newline + 1);
      if (line === "READY" && !readySettled) {
        readySettled = true;
        readyResolve();
      } else if (line.startsWith("RESULT ") && !resultSettled) {
        resultSettled = true;
        resultResolve(JSON.parse(line.slice("RESULT ".length)) as WorkerResult);
      }
      newline = stdout.indexOf("\n");
    }
  };
  child.stdout.on("data", consume);
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });
  child.on("error", (error) => {
    if (!readySettled) {
      readySettled = true;
      readyReject(error);
    }
    if (!resultSettled) {
      resultSettled = true;
      resultReject(error);
    }
  });
  child.on("exit", (code, signal) => {
    if (readySettled && resultSettled) return;
    const error = new Error(
      `${label} exited before ${readySettled ? "result" : "ready"}; ` +
        `code=${code} signal=${signal} stderr=${stderr}`,
    );
    if (!readySettled) {
      readySettled = true;
      readyReject(error);
    }
    if (!resultSettled) {
      resultSettled = true;
      resultReject(error);
    }
  });
  return { child, ready, done };
}

beforeAll(async () => {
  server = createServer(async (request: IncomingMessage, response) => {
    if (request.url !== "/oauth/token" || request.method !== "POST") {
      response.statusCode = 404;
      response.end();
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const submitted = new URLSearchParams(
      Buffer.concat(chunks).toString("utf8"),
    ).get("refresh_token");
    submittedRefreshTokens.push(submitted ?? "");
    activeRequests += 1;
    maxActiveRequests = Math.max(maxActiveRequests, activeRequests);

    const accepted = submitted === acceptedToken;
    let rotatedToken: string | null = null;
    if (accepted) {
      generation += 1;
      rotatedToken = `refresh-${generation}`;
      acceptedToken = rotatedToken;
    }

    await new Promise((resolve) => setTimeout(resolve, accepted ? 200 : 10));
    activeRequests -= 1;
    response.statusCode = accepted ? 200 : 400;
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify(
        accepted
          ? {
              access_token: `access-${generation}`,
              refresh_token: rotatedToken,
              token_type: "Bearer",
              expires_in: 3600,
              scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
            }
          : { error: "invalid_grant" },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (ORIGINAL_HOME === undefined) delete process.env.HERMES_HOME;
  else process.env.HERMES_HOME = ORIGINAL_HOME;
  rmSync(TEST_HOME, { recursive: true, force: true });
});

describe("workspace credential cross-process refresh integrity", () => {
  it("serializes independent module processes and never replays the old token", async () => {
    const { readWorkspaceCredential, writeWorkspaceCredential } =
      await import("../src/main/workspace-client");
    writeWorkspaceCredential({
      origin,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });
    const first = spawnRefreshWorker("first");
    const second = spawnRefreshWorker("second");

    await Promise.all([first.ready, second.ready]);
    first.child.stdin.end("go\n");
    second.child.stdin.end("go\n");
    const results = await Promise.all([first.done, second.done]);

    expect(results.every((result) => result.success)).toBe(true);
    expect(submittedRefreshTokens).toEqual(["refresh-1", "refresh-2"]);
    expect(new Set(submittedRefreshTokens).size).toBe(2);
    expect(maxActiveRequests).toBe(1);
    expect(results.map((result) => result.refreshToken).sort()).toEqual([
      "refresh-2",
      "refresh-3",
    ]);
    expect(readWorkspaceCredential(origin)?.refreshToken).toBe("refresh-3");
  });

  it("preserves different-origin rotations without exposing partial JSON", async () => {
    let releaseBoth: () => void = () => undefined;
    const bothRequestsReady = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });
    let arrived = 0;
    const responses = new Map<string, number>();
    const servers: Server[] = [];
    const origins: string[] = [];

    for (const label of ["alpha", "beta"]) {
      const refreshToken = `refresh-${label}-2`;
      const server = createServer(async (request, response) => {
        if (request.url !== "/oauth/token" || request.method !== "POST") {
          response.statusCode = 404;
          response.end();
          return;
        }
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        const submitted = new URLSearchParams(
          Buffer.concat(chunks).toString("utf8"),
        ).get("refresh_token");
        const accepted = submitted === `refresh-${label}-1`;
        responses.set(label, (responses.get(label) ?? 0) + 1);
        arrived += 1;
        if (arrived === 2) releaseBoth();
        await bothRequestsReady;
        response.statusCode = accepted ? 200 : 400;
        response.setHeader("content-type", "application/json");
        response.end(
          JSON.stringify(
            accepted
              ? {
                  access_token: `access-${label}-2`,
                  refresh_token: refreshToken,
                  token_type: "Bearer",
                  expires_in: 3600,
                  scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
                }
              : { error: "invalid_grant" },
          ),
        );
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      servers.push(server);
      origins.push(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      );
    }

    const {
      readWorkspaceCredential,
      workspaceCredentialPath,
      writeWorkspaceCredential,
    } = await import("../src/main/workspace-client");
    for (const [index, workerOrigin] of origins.entries()) {
      const label = index === 0 ? "alpha" : "beta";
      writeWorkspaceCredential({
        origin: workerOrigin,
        accessToken: `access-${label}-1`,
        refreshToken: `refresh-${label}-1`,
        expiresAt: Date.now() - 1000,
        tokenType: "Bearer",
        scopes: [...WORKSPACE_CONSOLE_SCOPES],
      });
    }

    const credentialPath = workspaceCredentialPath();
    const paddedStore = JSON.parse(readFileSync(credentialPath, "utf8")) as {
      grants: Record<string, unknown>;
    };
    paddedStore.grants["http://padding.invalid"] = {
      padding: "x".repeat(6 * 1024 * 1024),
    };
    writeFileSync(credentialPath, JSON.stringify(paddedStore), "utf8");

    let watching = true;
    let malformedSnapshots = 0;
    const watcher = (async () => {
      while (watching) {
        try {
          JSON.parse(readFileSync(credentialPath, "utf8"));
        } catch (error) {
          if (error instanceof SyntaxError) malformedSnapshots += 1;
          else throw error;
        }
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    })();
    const first = spawnRefreshWorker("alpha", origins[0]);
    const second = spawnRefreshWorker("beta", origins[1]);

    try {
      await Promise.all([first.ready, second.ready]);
      first.child.stdin.end("go\n");
      second.child.stdin.end("go\n");
      const results = await Promise.all([first.done, second.done]);
      watching = false;
      await watcher;

      expect(results).toMatchObject([
        { label: "alpha", success: true },
        { label: "beta", success: true },
      ]);
      expect(responses).toEqual(
        new Map([
          ["alpha", 1],
          ["beta", 1],
        ]),
      );
      expect(malformedSnapshots).toBe(0);
      expect(readWorkspaceCredential(origins[0])?.refreshToken).toBe(
        "refresh-alpha-2",
      );
      expect(readWorkspaceCredential(origins[1])?.refreshToken).toBe(
        "refresh-beta-2",
      );
    } finally {
      watching = false;
      await watcher;
      await Promise.all(
        servers.map(
          (activeServer) =>
            new Promise<void>((resolve) => activeServer.close(() => resolve())),
        ),
      );
    }
  });
});

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";

const ROOT = join(__dirname, "..", "..");
const SCRIPT = join(__dirname, "..", "scripts", "deploy-console.cjs");
const requireCjs = createRequire(import.meta.url);
const deploy = requireCjs(SCRIPT) as {
  assertConsoleContainerImageMatches: (input: {
    expectedImageId: string | null;
    containerImageId: string | null;
    project?: string;
    service?: string;
  }) => void;
  assertImageTagStillMatches: (input: {
    expectedImageId: string | null;
    taggedImageId: string | null;
    ref: string;
  }) => void;
  planConsoleEnvironment: (input: {
    image: string;
    tag: string;
    env: NodeJS.ProcessEnv;
  }) => NodeJS.ProcessEnv;
  planConsoleBuild: (input: {
    repoRoot: string;
    compose: string;
    service: string;
    passthrough?: string[];
    image: string;
    tag: string;
    env: NodeJS.ProcessEnv;
  }) => {
    command: string;
    args: string[];
    options: {
      cwd: string;
      stdio: "inherit";
      shell: boolean;
      env: NodeJS.ProcessEnv;
    };
  };
  planOperatorDeploy: (input: {
    nodePath: string;
    repoRoot: string;
    image: string;
    tag: string;
    env: NodeJS.ProcessEnv;
  }) => {
    command: string;
    args: string[];
    options: {
      cwd: string;
      stdio: "inherit";
      shell: boolean;
      env: NodeJS.ProcessEnv;
    };
  };
  planConsoleTokenRead: (input?: {
    repoRoot?: string;
    compose?: string;
    project?: string;
    service?: string;
    tokenPath?: string;
  }) => {
    command: string;
    args: string[];
    options: {
      cwd: string;
      shell: boolean;
    };
  };
  planConsoleTokenInspect: (input: {
    repoRoot?: string;
    containerId: string;
  }) => {
    command: string;
    args: string[];
    options: {
      cwd: string;
      shell: boolean;
    };
  };
  readConsoleToken: (input?: {
    repoRoot?: string;
    compose?: string;
    project?: string;
    service?: string;
    containerId?: string;
    run?: (
      command: string,
      args: string[],
      options: {
        cwd: string;
        shell: boolean;
      },
    ) => {
      status: number | null;
      stdout: string | null;
      stderr: string | null;
    };
  }) => string;
  bootstrapConsoleSession: (input: {
    base: string;
    token: string;
    fetchImpl?: typeof fetch;
  }) => Promise<{ sessionToken: string; expiresAt: number }>;
  servedBundle: (input: {
    base: string;
    token: string;
    fetchImpl?: typeof fetch;
  }) => Promise<string | null>;
  resolveConsoleIdentity: (env: NodeJS.ProcessEnv) => {
    image: string;
    tag: string;
    ref: string;
  };
  sh: (
    command: string,
    args: string[],
    options?: {
      cwd?: string;
      stdio?: "pipe" | "inherit";
      shell?: boolean;
      env?: NodeJS.ProcessEnv;
    },
  ) => {
    status: number | null;
    stdout: string | null;
    stderr: string | null;
  };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("deploy-console operator deployment", () => {
  it("resolves the default console image identity from an empty environment", () => {
    expect(deploy.resolveConsoleIdentity({})).toEqual({
      image: "cubecloud-console-backend-ci",
      tag: "smoke",
      ref: "cubecloud-console-backend-ci:smoke",
    });
  });

  it("preserves console image identity environment overrides", () => {
    expect(
      deploy.resolveConsoleIdentity({
        CONSOLE_IMAGE: "custom-console-image",
        CONSOLE_IMAGE_TAG: "custom-tag",
      }),
    ).toEqual({
      image: "custom-console-image",
      tag: "custom-tag",
      ref: "custom-console-image:custom-tag",
    });
  });

  it("does not retain the old direct Compose up argv", () => {
    const source = readFileSync(SCRIPT, "utf8").replace(/\s+/g, " ");

    expect(source).not.toContain(
      '["compose", "-f", COMPOSE, "up", "-d", "--no-deps", "--force-recreate", SERVICE',
    );
    expect(source).toMatch(
      /const build = sh\(\s*buildPlan\.command,\s*buildPlan\.args,\s*buildPlan\.options,?\s*\);/,
    );
  });

  it("plans the build and operator with local-smoke pins and an operator marker", () => {
    const env = {
      PATH: "existing-path",
      KEEP_ME: "inherited",
      CONSOLE_IMAGE: "stale-image",
      CONSOLE_IMAGE_TAG: "stale-tag",
      CONSOLE_PULL: "always",
    };

    const expectedConsoleEnv = {
      PATH: "existing-path",
      KEEP_ME: "inherited",
      CONSOLE_IMAGE: "cubecloud-console-backend-ci",
      CONSOLE_IMAGE_TAG: "smoke",
      CONSOLE_PULL: "build",
    };
    const expectedOperatorEnv = {
      ...expectedConsoleEnv,
      CUBECLOUD_STACK_LOCAL_DEPLOY: "1",
    };
    const compose = join(ROOT, "compose.stack.yaml");
    const buildPlan = deploy.planConsoleBuild({
      repoRoot: ROOT,
      compose,
      service: "console-backend",
      passthrough: ["--pull"],
      image: "cubecloud-console-backend-ci",
      tag: "smoke",
      env,
    });
    const operatorPlan = deploy.planOperatorDeploy({
      nodePath: "fixed-node",
      repoRoot: ROOT,
      image: "cubecloud-console-backend-ci",
      tag: "smoke",
      env,
    });

    expect(
      deploy.planConsoleEnvironment({
        image: "cubecloud-console-backend-ci",
        tag: "smoke",
        env,
      }),
    ).toEqual(expectedConsoleEnv);
    expect(buildPlan).toEqual({
      command: "docker",
      args: ["compose", "-f", compose, "build", "console-backend", "--pull"],
      options: {
        cwd: ROOT,
        stdio: "inherit",
        shell: false,
        env: expectedConsoleEnv,
      },
    });
    expect(operatorPlan).toEqual({
      command: "fixed-node",
      args: [join(ROOT, "scripts", "agentic-os-stack.cjs"), "up", "full"],
      options: {
        cwd: ROOT,
        stdio: "inherit",
        shell: false,
        env: expectedOperatorEnv,
      },
    });
    expect(buildPlan.options.env).not.toHaveProperty(
      "CUBECLOUD_STACK_LOCAL_DEPLOY",
    );
    expect(operatorPlan.options.env).toMatchObject({
      CONSOLE_IMAGE: "cubecloud-console-backend-ci",
      CONSOLE_IMAGE_TAG: "smoke",
      CONSOLE_PULL: "build",
      CUBECLOUD_STACK_LOCAL_DEPLOY: "1",
    });
    expect(existsSync(operatorPlan.args[0])).toBe(true);

    const composeSource = readFileSync(compose, "utf8");
    expect(composeSource).toContain(
      "image: ${CONSOLE_IMAGE:-ghcr.io/jzkk720/cubecloud-console-backend}:" +
        "${CONSOLE_IMAGE_TAG:-sha-bdf8690@sha256:437ea03802a1dd0167d14443529b1bf77e4c39939f4b46773851159754bd28fa}",
    );
    const plannedRef =
      `${buildPlan.options.env.CONSOLE_IMAGE}:` +
      buildPlan.options.env.CONSOLE_IMAGE_TAG;
    expect(plannedRef).toBe("cubecloud-console-backend-ci:smoke");
    expect(plannedRef).not.toBe(
      "ghcr.io/jzkk720/cubecloud-console-backend:edge",
    );
  });

  it("reads the out-of-band console token from the private temp path", () => {
    expect(deploy.planConsoleTokenRead()).toEqual({
      command: "docker",
      args: [
        "compose",
        "-p",
        "cubecloud-stack",
        "-f",
        join(ROOT, "compose.stack.yaml"),
        "exec",
        "-T",
        "console-backend",
        "cat",
        "/tmp/cubecloud-console/6770/operator-token",
      ],
      options: {
        cwd: ROOT,
        shell: false,
      },
    });
  });

  it("reads an absolute configured console token file", () => {
    const plan = deploy.planConsoleTokenRead({
      tokenPath: "/run/cubecloud-console/operator-token.custom",
    });

    expect(plan.args.at(-1)).toBe(
      "/run/cubecloud-console/operator-token.custom",
    );
  });

  it("plans a fixed Config.Env inspect for the verified container", () => {
    expect(
      deploy.planConsoleTokenInspect({
        containerId: "0123456789ab",
      }),
    ).toEqual({
      command: "docker",
      args: [
        "inspect",
        "--type",
        "container",
        "--format",
        "{{json .Config.Env}}",
        "0123456789ab",
      ],
      options: {
        cwd: ROOT,
        shell: false,
      },
    });
  });

  it("reads a container environment override when process env is absent", () => {
    vi.stubEnv("CONSOLE_KERNEL_TOKEN_FILE", undefined);
    vi.stubEnv("CONSOLE_KERNEL_TOKEN", "host-scoped-legacy-cookie");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const calls: Array<{
      command: string;
      args: string[];
      options: { cwd: string; shell: boolean };
    }> = [];
    const token = deploy.readConsoleToken({
      containerId: "0123456789ab",
      run: (command, args, options) => {
        calls.push({ command, args, options });
        if (args[0] === "inspect") {
          return {
            status: 0,
            stdout:
              '["PATH=/usr/bin","CONSOLE_KERNEL_TOKEN_FILE=/run/from-container/operator-token"]\n',
            stderr: "",
          };
        }
        if (args.includes("cat")) {
          return {
            status: 0,
            stdout: "container-token\n",
            stderr: "",
          };
        }
        throw new Error(`unexpected command: ${args.join(" ")}`);
      },
    });

    expect(token).toBe("container-token");
    expect(calls).toEqual([
      {
        command: "docker",
        args: [
          "inspect",
          "--type",
          "container",
          "--format",
          "{{json .Config.Env}}",
          "0123456789ab",
        ],
        options: { cwd: ROOT, shell: false },
      },
      {
        command: "docker",
        args: [
          "compose",
          "-p",
          "cubecloud-stack",
          "-f",
          join(ROOT, "compose.stack.yaml"),
          "exec",
          "-T",
          "console-backend",
          "cat",
          "/run/from-container/operator-token",
        ],
        options: { cwd: ROOT, shell: false },
      },
    ]);
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("uses the default path when process env is absent and the container override is blank", () => {
    vi.stubEnv("CONSOLE_KERNEL_TOKEN_FILE", undefined);
    const catCalls: string[][] = [];

    const token = deploy.readConsoleToken({
      containerId: "abcdef123456",
      run: (_command, args) => {
        if (args[0] === "inspect") {
          return {
            status: 0,
            stdout:
              '["PATH=/usr/bin","CONSOLE_KERNEL_TOKEN_FILE=","OTHER=value"]\n',
            stderr: "",
          };
        }
        if (args.includes("cat")) catCalls.push(args);
        return {
          status: 0,
          stdout: "default-token\n",
          stderr: "",
        };
      },
    });

    expect(token).toBe("default-token");
    expect(catCalls).toEqual([
      [
        "compose",
        "-p",
        "cubecloud-stack",
        "-f",
        join(ROOT, "compose.stack.yaml"),
        "exec",
        "-T",
        "console-backend",
        "cat",
        "/tmp/cubecloud-console/6770/operator-token",
      ],
    ]);
  });

  it("rejects a relative token path reported by the running container", () => {
    const catCalls: string[][] = [];

    expect(() =>
      deploy.readConsoleToken({
        containerId: "abcdef123456",
        run: (_command, args) => {
          if (args.includes("cat")) catCalls.push(args);
          if (args[0] === "inspect") {
            return {
              status: 0,
              stdout: '["CONSOLE_KERNEL_TOKEN_FILE=relative/operator-token"]\n',
              stderr: "",
            };
          }
          return {
            status: 0,
            stdout: "",
            stderr: "",
          };
        },
      }),
    ).toThrow("CONSOLE_KERNEL_TOKEN_FILE must be an absolute container path");
    expect(catCalls).toEqual([]);
  });

  it("bootstraps a browser session without cookies or token URLs", async () => {
    const token = "operator-test-token";
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const session = await deploy.bootstrapConsoleSession({
      base: "http://127.0.0.1:6770",
      token,
      fetchImpl: (async (url, init) => {
        calls.push({ url: String(url), init });
        return new Response(
          JSON.stringify({
            sessionToken: "a".repeat(43),
            expiresAt: Date.now() + 60_000,
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }) as typeof fetch,
    });

    expect(session.sessionToken).toBe("a".repeat(43));
    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:6770/api/console/bootstrap",
        init: {
          method: "POST",
          headers: {
            origin: "http://127.0.0.1:6770",
            "sec-fetch-site": "same-origin",
            "x-console-token": token,
          },
          credentials: "omit",
          cache: "no-store",
          signal: expect.any(AbortSignal),
        },
      },
    ]);
    expect(calls[0]?.url).not.toContain(token);
  });

  it("rejects a bootstrap response that sets any cookie", async () => {
    await expect(
      deploy.bootstrapConsoleSession({
        base: "http://127.0.0.1:6770",
        token: "operator-test-token",
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              sessionToken: "a".repeat(43),
              expiresAt: Date.now() + 60_000,
            }),
            {
              status: 200,
              headers: { "set-cookie": "console_token=raw-token" },
            },
          )) as typeof fetch,
      }),
    ).rejects.toThrow("unexpectedly set a cookie");
  });

  it("loads the served bundle only after authenticated session bootstrap", async () => {
    const requests: string[] = [];
    const bundle = await deploy.servedBundle({
      base: "http://127.0.0.1:6770",
      token: "operator-test-token",
      fetchImpl: (async (url, init) => {
        const target = String(url);
        requests.push(target);
        if (target.endsWith("/api/console/bootstrap")) {
          return new Response(
            JSON.stringify({
              sessionToken: "a".repeat(43),
              expiresAt: Date.now() + 60_000,
            }),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            },
          );
        }
        if (target.endsWith("/api/console/kernelHome")) {
          expect(init).toMatchObject({
            method: "POST",
            headers: {
              origin: "http://127.0.0.1:6770",
              "sec-fetch-site": "same-origin",
              "x-console-session": "a".repeat(43),
              "x-console-client-id": "deploy-console-probe",
            },
            credentials: "omit",
          });
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
        expect(init).toMatchObject({
          credentials: "omit",
        });
        return new Response(
          '<script src="/assets/index-deployed-hash.js"></script>',
          { status: 200 },
        );
      }) as typeof fetch,
    });

    expect(bundle).toBe("index-deployed-hash.js");
    expect(requests).toEqual([
      "http://127.0.0.1:6770/api/console/bootstrap",
      "http://127.0.0.1:6770/api/console/kernelHome",
      "http://127.0.0.1:6770/",
    ]);
  });

  it.each(["compose.console.yaml", "compose.stack.yaml"])(
    "%s separates the Helix MCP host publication from its container bind",
    (composeFile) => {
      const source = readFileSync(join(ROOT, composeFile), "utf8");

      expect(source).toContain(
        '- "127.0.0.1:${FOUNDRY_MCP_HOST_PORT:-6786}:6785"',
      );
      expect(source).toContain('FOUNDRY_MCP_PORT: "6785"');
      expect(source).toContain(
        'FOUNDRY_MCP_HOST_PORT: "${FOUNDRY_MCP_HOST_PORT:-6786}"',
      );
      expect(source).toContain(
        "FOUNDRY_MCP_ADVERTISED_HOST: ${FOUNDRY_MCP_ADVERTISED_HOST:-host.docker.internal}",
      );
      expect(source).not.toContain("FOUNDRY_MCP_ADVERTISED_PORT");
    },
  );

  it.each(["compose.console.yaml", "compose.stack.yaml"])(
    "%s keeps the console runtime identity overrideable",
    (composeFile) => {
      const source = readFileSync(join(ROOT, composeFile), "utf8");

      expect(source).toContain(
        'user: "${CONSOLE_UID:-1000}:${CONSOLE_GID:-1000}"',
      );
      expect(source).toContain(
        "- ${CONSOLE_HERMES_HOME:-console-data}:/data/hermes",
      );
      expect(source).toContain(
        "CONSOLE_KERNEL_TOKEN_FILE: ${CONSOLE_KERNEL_TOKEN_FILE:-}",
      );
      expect(source).toContain(
        "CONSOLE_KERNEL_BOOTSTRAP_TOKEN: ${CONSOLE_KERNEL_BOOTSTRAP_TOKEN:-}",
      );
      expect(source).not.toContain(
        "CONSOLE_KERNEL_TOKEN: ${CONSOLE_KERNEL_TOKEN:-}",
      );
    },
  );

  it.each(["compose.console.yaml", "compose.stack.yaml"])(
    "%s passes the matching device secret and V2 bootstrap token to the console",
    (composeFile) => {
      const secret = "compose-render-test-secret";
      const bootstrapToken = "compose-render-bootstrap-token";
      const rendered = spawnSync(
        "docker",
        ["compose", "-f", composeFile, "config", "--format", "json"],
        {
          cwd: ROOT,
          encoding: "utf8",
          env: {
            ...process.env,
            CUBECLOUD_DEVICE_CLIENT_SECRET: secret,
            CONSOLE_KERNEL_BOOTSTRAP_TOKEN: bootstrapToken,
            CONSOLE_KERNEL_TOKEN: "host-scoped-legacy-cookie",
          },
        },
      );

      expect(rendered.status, rendered.stderr).toBe(0);
      const config = JSON.parse(rendered.stdout) as {
        services: {
          "console-backend": { environment: Record<string, string> };
        };
      };
      expect(
        config.services["console-backend"].environment
          .CUBECLOUD_DEVICE_CLIENT_SECRET,
      ).toBe(secret);
      expect(
        config.services["console-backend"].environment
          .CONSOLE_KERNEL_BOOTSTRAP_TOKEN,
      ).toBe(bootstrapToken);
      expect(
        config.services["console-backend"].environment.CONSOLE_KERNEL_TOKEN,
      ).toBeUndefined();
    },
  );

  it("documents adopted profile ownership while preserving the named-volume identity", () => {
    const environment = readFileSync(
      join(ROOT, ".env.console.example"),
      "utf8",
    );
    const dockerfile = readFileSync(
      join(ROOT, "agent-desktop", "console-backend", "Dockerfile"),
      "utf8",
    );

    expect(environment).toContain(
      "# Set CONSOLE_UID to the bind mount's numeric owner UID.",
    );
    expect(environment).toContain(
      "# Keep CONSOLE_GID at the Foundry token group's numeric GID.",
    );
    expect(environment).toContain(
      "# Current setup: CONSOLE_UID=10000 and CONSOLE_GID=1000.",
    );
    expect(dockerfile).toContain("HERMES_HOME=/data/hermes");
    expect(dockerfile).toContain("chown -R 1000:1000 /data/hermes");
  });

  it("documents a blank device client secret that must match the workspace", () => {
    const environment = readFileSync(
      join(ROOT, ".env.console.example"),
      "utf8",
    );

    expect(environment).toMatch(
      /^CUBECLOUD_DEVICE_CLIENT_SECRET=$/m,
    );
    expect(environment.toLowerCase()).toContain("must match");
  });

  it("documents the out-of-band token retrieval commands", () => {
    const environment = readFileSync(
      join(ROOT, ".env.console.example"),
      "utf8",
    );
    const core = readFileSync(join(ROOT, "compose.console.yaml"), "utf8");
    const full = readFileSync(join(ROOT, "compose.stack.yaml"), "utf8");
    const tokenPath = "/tmp/cubecloud-console/6770/operator-token";

    expect(environment).toContain(
      `docker compose -p cc -f compose.console.yaml exec -T console-backend cat ${tokenPath}`,
    );
    expect(environment).toContain(
      `docker compose -p cubecloud-stack -f compose.stack.yaml exec -T console-backend cat ${tokenPath}`,
    );
    expect(core).toContain(`cat ${tokenPath}`);
    expect(full).toContain(`cat ${tokenPath}`);
    expect(environment).toContain("CONSOLE_KERNEL_BOOTSTRAP_TOKEN=");
    expect(environment).not.toMatch(/^CONSOLE_KERNEL_TOKEN=$/m);
    expect(environment).toContain("CONSOLE_KERNEL_TOKEN_FILE=");
    expect(environment).toContain("must be an absolute container path");
  });

  it("uses an explicit environment in sh calls", () => {
    const result = deploy.sh(
      process.execPath,
      ["-e", "process.stdout.write(process.env.DEPLOY_CONSOLE_SH_ENV || '')"],
      {
        env: {
          ...process.env,
          DEPLOY_CONSOLE_SH_ENV: "explicit-env",
        },
      },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toBe("explicit-env");
  });

  it("accepts the ordinary matching image identity", () => {
    const imageId = "sha256:0123456789abcdef";

    expect(() =>
      deploy.assertImageTagStillMatches({
        expectedImageId: imageId,
        taggedImageId: imageId,
        ref: "cubecloud-console-backend:local-test",
      }),
    ).not.toThrow();
    expect(() =>
      deploy.assertConsoleContainerImageMatches({
        expectedImageId: imageId,
        containerImageId: imageId,
      }),
    ).not.toThrow();
  });

  it("rejects a different backend image with the same bundle hash", () => {
    const after = {
      id: "sha256:built-image",
      bundle: "index-same-hash.js",
    };
    const container = {
      id: "sha256:different-backend",
      bundle: after.bundle,
    };

    expect(container.bundle).toBe(after.bundle);
    expect(() =>
      deploy.assertConsoleContainerImageMatches({
        expectedImageId: after.id,
        containerImageId: container.id,
      }),
    ).toThrow(
      "running cubecloud-stack console-backend container uses image " +
        "sha256:different-backend; expected sha256:built-image",
    );
  });

  it("rejects a missing or retargeted local image tag after up", () => {
    expect(() =>
      deploy.assertImageTagStillMatches({
        expectedImageId: "sha256:built-image",
        taggedImageId: null,
        ref: "cubecloud-console-backend:local-test",
      }),
    ).toThrow(
      "local image tag cubecloud-console-backend:local-test is missing",
    );
    expect(() =>
      deploy.assertImageTagStillMatches({
        expectedImageId: "sha256:built-image",
        taggedImageId: "sha256:other-image",
        ref: "cubecloud-console-backend:local-test",
      }),
    ).toThrow(
      "local image tag cubecloud-console-backend:local-test changed after operator up",
    );
  });

  it("rejects a missing running console container image", () => {
    expect(() =>
      deploy.assertConsoleContainerImageMatches({
        expectedImageId: "sha256:built-image",
        containerImageId: null,
      }),
    ).toThrow("running cubecloud-stack console-backend container is missing");
  });
});

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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
    expect(source).toContain(
      "const build = sh( buildPlan.command, buildPlan.args, buildPlan.options, );",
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

    expect(deploy.planConsoleEnvironment({
      image: "cubecloud-console-backend-ci",
      tag: "smoke",
      env,
    })).toEqual(expectedConsoleEnv);
    expect(buildPlan).toEqual({
      command: "docker",
      args: [
        "compose",
        "-f",
        compose,
        "build",
        "console-backend",
        "--pull",
      ],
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
        "${CONSOLE_IMAGE_TAG:-2.10.98@sha256:cba1a1b23dec05dcada8e603230e15815608f6f2b392c3500a64e85e402de165}",
    );
    const plannedRef =
      `${buildPlan.options.env.CONSOLE_IMAGE}:` +
      buildPlan.options.env.CONSOLE_IMAGE_TAG;
    expect(plannedRef).toBe("cubecloud-console-backend-ci:smoke");
    expect(plannedRef).not.toBe(
      "ghcr.io/jzkk720/cubecloud-console-backend:edge",
    );
  });

  it("uses an explicit environment in sh calls", () => {
    const result = deploy.sh(
      process.execPath,
      [
        "-e",
        "process.stdout.write(process.env.DEPLOY_CONSOLE_SH_ENV || '')",
      ],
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
    ).toThrow("local image tag cubecloud-console-backend:local-test is missing");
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

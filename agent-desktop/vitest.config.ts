import { resolve } from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@renderer": resolve(__dirname, "src/renderer/src"),
      "@shared": resolve(__dirname, "src/shared"),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    passWithNoTests: true,
    setupFiles: ["./src/renderer/src/test/setup.ts"],
    // 20s gives slow / integration-style tests headroom on
    // underpowered CI runners. The default 5s is tight enough
    // that locale-persistence and docker-runtimes have been
    // hitting it on a full-suite run; both pass in well under
    // 2s when run in isolation.
    testTimeout: 20_000,
    // The shared `@cubecloud/platform-core` package ships its own unit
    // tests, but the package has no `test` script and this config's
    // `include` was scoped to agent-desktop — so ~59 tests were written,
    // committed, and NEVER executed (CI only typechecks that workspace).
    // A second project runs them in a Node environment (they are pure
    // logic; the jsdom setup file above would only slow them down).
    //
    // NOTE: each project sets its own `include` explicitly. Projects
    // inherit the root `test` config, so leaving `include` unset here
    // would make BOTH projects run the agent-desktop suite — and the
    // renderer tests fail under `environment: "node"`.
    projects: [
      {
        extends: true,
        test: {
          name: "agent-desktop",
          environment: "jsdom",
          setupFiles: ["./src/renderer/src/test/setup.ts"],
          include: [
            "src/**/*.test.ts",
            "src/**/*.test.tsx",
            "tests/**/*.test.ts",
            "tests/**/*.test.tsx",
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "platform-core",
          environment: "node",
          setupFiles: [],
          include: ["../packages/platform-core/tests/**/*.test.ts"],
        },
      },
    ],
  },
});

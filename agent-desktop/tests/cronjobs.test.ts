import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { execFileSpy, remoteRef } = vi.hoisted(() => ({
  execFileSpy: vi.fn(
    (
      _file: string,
      _args: string[],
      _options: Record<string, unknown>,
      callback: (err: Error | null, stdout: string, stderr: string) => void,
    ) => callback(null, "ok", ""),
  ),
  remoteRef: {
    enabled: false,
    profile: null as string | null,
  },
}));

vi.mock("child_process", () => ({
  execFile: execFileSpy,
  default: { execFile: execFileSpy },
}));

vi.mock("../src/main/utils", () => ({
  profileHome: () => "C:/hermes",
}));

vi.mock("../src/main/hermes", () => ({
  isRemoteMode: () => remoteRef.enabled,
  resolveRuntimeTarget: (profile?: string) => {
    remoteRef.profile = profile ?? null;
    return {
      baseUrl: "http://127.0.0.1:8642",
      authHeaders: { Authorization: "Bearer process-runtime-key" },
    };
  },
}));

// cronjobs.ts imports these from "./homer" (the module was renamed from
// installer). Mocking the old path left this a dead mock, so the real
// platform-branching hermesCliArgs() ran and the assertion only held on
// Windows.
vi.mock("../src/main/homer", () => ({
  HERMES_HOME: "C:/hermes",
  HERMES_PYTHON: "C:/hermes/hermes-agent/venv/Scripts/pythonw.exe",
  HERMES_SCRIPT: "C:/hermes/hermes-agent/venv/bin/hermes",
  hermesCliArgs: (args: string[] = []) => ["-m", "hermes_cli.main", ...args],
}));

describe("createCronJob", () => {
  beforeEach(() => {
    execFileSpy.mockClear();
    remoteRef.enabled = false;
    remoteRef.profile = null;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("passes the prompt as the cron create positional argument before flags", async () => {
    const { createCronJob } = await import("../src/main/cronjobs");

    await createCronJob(
      "7 17 * * *",
      "Create a daily brief with local news, weather, and quotes.",
      "Daily brief",
      "telegram",
    );

    expect(execFileSpy).toHaveBeenCalledTimes(1);
    expect(execFileSpy.mock.calls[0][1]).toEqual([
      "-m",
      "hermes_cli.main",
      "cron",
      "create",
      "7 17 * * *",
      "Create a daily brief with local news, weather, and quotes.",
      "--name",
      "Daily brief",
      "--deliver",
      "telegram",
    ]);
    expect(execFileSpy.mock.calls[0][1]).not.toContain("--");
  });

  it("uses the resolved runtime URL, credential, and profile remotely", async () => {
    remoteRef.enabled = true;
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ jobs: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { listCronJobs } = await import("../src/main/cronjobs");
    await listCronJobs(true, "audit-profile");

    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:8642/api/jobs?include_disabled=true",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer process-runtime-key",
        }),
      }),
    );
    expect(remoteRef.profile).toBe("audit-profile");
  });
});

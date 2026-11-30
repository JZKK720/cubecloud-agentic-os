import { beforeEach, describe, expect, it, vi } from "vitest";
import http from "http";

const { execFileSpy, execFilePromisifiedSpy, mockState } = vi.hoisted(() => {
  const promisifyCustom = Symbol.for("nodejs.util.promisify.custom");
  const mockState = {
    dockerPsStdout: "",
    probedHealthUrls: [] as string[],
  };
  const execFilePromisifiedSpy = vi.fn(async () => ({
    stdout: mockState.dockerPsStdout,
    stderr: "",
  }));
  const execFileSpy = vi.fn(
    (
      _file: string,
      _args: string[],
      _options: Record<string, unknown>,
      callback: (err: Error | null, stdout: string, stderr: string) => void,
    ) => callback(null, mockState.dockerPsStdout, ""),
  ) as typeof vi.fn & Record<symbol, unknown>;
  execFileSpy[promisifyCustom] = execFilePromisifiedSpy;

  return {
    mockState,
    execFileSpy,
    execFilePromisifiedSpy,
  };
});

vi.mock("child_process", () => ({
  execFile: execFileSpy,
  default: { execFile: execFileSpy },
}));

describe("discoverDockerRuntimes", () => {
  beforeEach(() => {
    vi.resetModules();
    execFileSpy.mockClear();
    execFilePromisifiedSpy.mockClear();
    mockState.dockerPsStdout = "";
    mockState.probedHealthUrls = [];
  });

  it("discovers a Hermes gateway container on its published port", async () => {
    mockState.dockerPsStdout = [
      JSON.stringify({
        ID: "abc123",
        Names: "hermes-gateway",
        Image: "ghcr.io/nousresearch/hermes-agent:latest",
        Status: "Up 5 minutes",
        Ports: "0.0.0.0:8642->8642/tcp",
        Labels:
          "com.docker.compose.project=hermes,com.docker.compose.service=gateway",
      }),
    ].join("\n");

    const requestSpy = vi
      .spyOn(http, "request")
      .mockImplementation((target: unknown, ...rest: unknown[]) => {
        const targetUrl = String(target);
        mockState.probedHealthUrls.push(targetUrl);
        const callback = rest[rest.length - 1] as (response: {
          statusCode: number;
          on: (event: string, handler: (chunk?: Buffer) => void) => void;
          resume: () => void;
        }) => void;
        const isHealth = targetUrl === "http://127.0.0.1:8642/health";
        callback({
          statusCode: isHealth ? 200 : 404,
          on: (event, handler) => {
            if (event === "data" && isHealth) {
              handler(Buffer.from('{"status":"healthy"}'));
            }
            if (event === "end") {
              handler();
            }
          },
          resume: () => {},
        });

        return {
          on: () => {},
          end: () => {},
          destroy: () => {},
        } as unknown as ReturnType<typeof http.request>;
      });

    try {
      const { discoverDockerRuntimes } = await import(
        "../src/main/docker-runtimes"
      );
      const result = await discoverDockerRuntimes();

      expect(execFilePromisifiedSpy).toHaveBeenCalledTimes(1);
      expect(mockState.probedHealthUrls).toContain(
        "http://127.0.0.1:8642/health",
      );
      expect(result.runtimes[0]?.kind).toBe("hermes");
      expect(result.runtimes[0]?.port).toBe(8642);
    } finally {
      requestSpy.mockRestore();
    }
  });
});
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("xerj probe", () => {
  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reachable endpoint returns cluster and index inventory", async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url === "http://127.0.0.1:9200") {
        return jsonResponse({ version: { number: "1.0.0-rc.100" } });
      }
      if (url.endsWith("/_cluster/health")) {
        return jsonResponse({ status: "green" });
      }
      if (url.includes("/_cat/indices")) {
        return jsonResponse([{ index: "ax-a" }, { index: "ax-b" }]);
      }
      return new Response("{}", { status: 404 });
    });

    const { probeXerj } = await import("../src/main/xerj-probe");
    const result = await probeXerj("http://127.0.0.1:9200", {
      authHeader: "ApiKey test",
    });

    expect(result.reachable).toBe(true);
    expect(result.version).toBe("1.0.0-rc.100");
    expect(result.clusterStatus).toBe("green");
    expect(result.indexCount).toBe(2);
    expect(result.error).toBeNull();
  });

  it("auth failure on inventory degrades with auth note", async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url === "http://127.0.0.1:9200") {
        return jsonResponse({ version: { number: "1.0.0-rc.100" } });
      }
      return new Response("unauthorized", { status: 401 });
    });

    const { probeXerj } = await import("../src/main/xerj-probe");
    const result = await probeXerj("http://127.0.0.1:9200");

    expect(result.reachable).toBe(true);
    expect(result.authNote).toMatch(/authorization/i);
    expect(result.clusterStatus).toBeNull();
    expect(result.indexCount).toBeNull();
  });

  it("network failure returns unreachable without throwing", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
    const { probeXerj } = await import("../src/main/xerj-probe");
    const result = await probeXerj("http://127.0.0.1:9200");
    expect(result.reachable).toBe(false);
    expect(result.error).toMatch(/ECONNREFUSED/);
  });

  it("normalizes valid urls and rejects invalid schemes", async () => {
    const { normalizeXerjBaseUrl } = await import("../src/main/xerj-probe");
    expect(normalizeXerjBaseUrl("http://127.0.0.1:9200/")).toBe(
      "http://127.0.0.1:9200",
    );
    expect(normalizeXerjBaseUrl("https://example.com:9443/")).toBe(
      "https://example.com:9443",
    );
    expect(normalizeXerjBaseUrl("ftp://127.0.0.1:9200")).toBeNull();
  });
});

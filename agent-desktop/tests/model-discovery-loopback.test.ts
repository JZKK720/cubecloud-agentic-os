/**
 * Container loopback escape hatch.
 *
 * The browser shell runs the backend in a container with its own loopback, so
 * an Ollama saved against 127.0.0.1 is invisible from inside. These tests pin
 * the rewrite that retries the same request against the Docker host, and the
 * cases where it must stay out of the way.
 */
import { describe, expect, it } from "vitest";
import { loopbackFallbackUrl } from "../src/main/model-discovery";

describe("loopbackFallbackUrl", () => {
  it("rewrites 127.0.0.1 to the Docker host, keeping port and path", () => {
    expect(loopbackFallbackUrl("http://127.0.0.1:11434/v1/models")).toBe(
      "http://host.docker.internal:11434/v1/models",
    );
  });

  it("rewrites localhost and IPv6 loopback", () => {
    expect(loopbackFallbackUrl("http://localhost:1234/v1/models")).toBe(
      "http://host.docker.internal:1234/v1/models",
    );
    expect(loopbackFallbackUrl("http://[::1]:11434/api/tags")).toBe(
      "http://host.docker.internal:11434/api/tags",
    );
  });

  it("preserves the scheme so an https endpoint is not downgraded", () => {
    expect(loopbackFallbackUrl("https://127.0.0.1:8443/v1/models")).toBe(
      "https://host.docker.internal:8443/v1/models",
    );
  });

  it("drops no query string", () => {
    expect(loopbackFallbackUrl("http://127.0.0.1:11434/v1/models?x=1")).toBe(
      "http://host.docker.internal:11434/v1/models?x=1",
    );
  });

  it("returns null for an already-remote host, so a real endpoint is untouched", () => {
    expect(loopbackFallbackUrl("http://192.168.1.50:8000/v1/models")).toBeNull();
    expect(loopbackFallbackUrl("https://api.anthropic.com/v1/models")).toBeNull();
    expect(
      loopbackFallbackUrl("http://host.docker.internal:11434/v1/models"),
    ).toBeNull();
  });

  it("returns null for an unparseable URL instead of throwing", () => {
    expect(loopbackFallbackUrl("not a url")).toBeNull();
    expect(loopbackFallbackUrl("")).toBeNull();
  });
});

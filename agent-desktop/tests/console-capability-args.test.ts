// A non-array JSON body must not reach a capability handler.
//
// Why this exists: `createConsoleServer` parses the body and hands it to the
// handler as `args: unknown[]`. A caller posting `{}` instead of `[]` therefore
// delivers an object, and the first handler that indexes it (`args[0]`) throws
// inside its own spread — a 500 that reads like a defect in the capability
// rather than a malformed request.
//
// Measured on the live stack (`helixFoundryInspect`, `workspaceConsoleUrl`):
//   body `[ ]` -> 200 with the real value
//   body `{ }` -> 500 "Spread syntax requires ...iterable[Symbol.iterator]"
//
// Browsers never hit this (the shim always sends an array), so it only bites an
// operator driving `/api/console/*` by hand. The answer is a 400 that names the
// expected shape.

import { afterEach, describe, expect, it } from "vitest";
import { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ConsoleRouteRegistry, createConsoleServer } from "../console-backend/registry";

const TOKEN = "test-token";

let server: Server | null = null;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  }
});

/** Boot the real server with one capability that indexes args[0]. */
async function boot(): Promise<{
  port: number;
  calls: unknown[][];
  sessionToken: string;
}> {
  const registry = new ConsoleRouteRegistry();
  const calls: unknown[][] = [];
  registry.register({
    name: "needsArg",
    ipcChannel: "needs-arg",
    handler: async (args: unknown[]) => {
      calls.push(args);
      // The exact expression that throws when `args` is an object.
      const first = String(args[0] ?? "");
      return { ok: true, first };
    },
  });

  const app = createConsoleServer(registry, {
    authToken: TOKEN,
  });
  // `createConsoleServer` already returns a listening-capable Server; wrapping
  // it in a second createServer() registers a handler that never responds.
  server = app;
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const port = (server!.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const bootstrap = await fetch(`${base}/api/console/bootstrap`, {
    method: "POST",
    headers: {
      origin: base,
      "sec-fetch-site": "same-origin",
      "x-console-token": TOKEN,
    },
  });
  const session = (await bootstrap.json()) as { sessionToken: string };
  return { port, calls, sessionToken: session.sessionToken };
}

async function post(
  port: number,
  sessionToken: string,
  body: string,
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`http://127.0.0.1:${port}/api/console/needsArg`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-console-session": sessionToken,
      "x-console-client-id": "client-a",
      origin: `http://127.0.0.1:${port}`,
      "sec-fetch-site": "same-origin",
    },
    body,
  });
  return { status: res.status, json: await res.json() };
}

describe("capability args shape", () => {
  it("dispatches a JSON array body", async () => {
    const { port, calls, sessionToken } = await boot();
    const { status, json } = await post(port, sessionToken, '["hello"]');
    expect(status).toBe(200);
    expect(json).toEqual({ ok: true, first: "hello" });
    expect(calls).toEqual([["hello"]]);
  });

  it("rejects an object body with 400 and never invokes the handler", async () => {
    const { port, calls, sessionToken } = await boot();
    const { status, json } = await post(port, sessionToken, "{}");
    expect(status).toBe(400);
    expect((json as { error: string }).error).toMatch(/array/i);
    // The handler must not run: that is what turned a bad request into a 500.
    expect(calls).toEqual([]);
  });

  it("still distinguishes malformed JSON from a wrong shape", async () => {
    const { port, sessionToken } = await boot();
    const { status, json } = await post(port, sessionToken, "{not json");
    expect(status).toBe(400);
    expect((json as { error: string }).error).toMatch(/invalid JSON/i);
  });
});

// Guard: leaving SSH mode must tear down the SSH tunnel.
//
// Root cause this guards against: the SSH tunnel is a long-lived
// `ssh -L <localPort>:127.0.0.1:<remotePort>` child process. The
// `set-connection-config` handler persisted the new mode but never stopped it,
// so switching to local (or to a plain remote URL) left a forwarded port and an
// SSH connection running for a session the user had already left — until app
// quit. The only other stop paths are the manual "stop tunnel" button and
// before-quit.
//
// The tunnel state lives in module-private variables (`tunnelProcess`,
// `activeConfig`) in ssh-tunnel.ts with no test seam, so this pins the
// wiring at the handler rather than the process lifecycle. Same source-text
// convention already used by managed-apps.test.ts for the cross-block-write ban.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = join(__dirname, "..");
const mainSrc = readFileSync(join(ROOT, "src/main/index.ts"), "utf-8");

/** Extract the body of a `ipcMain.handle("<channel>", ...)` registration. */
function handlerBody(channel: string): string {
  const start = mainSrc.indexOf(`"${channel}"`);
  expect(start, `channel ${channel} must be registered`).toBeGreaterThan(-1);
  // Walk braces from the first `{` after the channel name to find the body.
  const open = mainSrc.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < mainSrc.length; i++) {
    if (mainSrc[i] === "{") depth++;
    else if (mainSrc[i] === "}") {
      depth--;
      if (depth === 0) return mainSrc.slice(open, i + 1);
    }
  }
  return mainSrc.slice(open);
}

describe("connection-mode transitions", () => {
  it("set-connection-config stops the SSH tunnel when leaving ssh mode", () => {
    const body = handlerBody("set-connection-config");
    expect(
      body,
      "leaving ssh mode must call stopSshTunnel() — otherwise the forwarded port and SSH connection outlive the session",
    ).toMatch(/stopSshTunnel\(\)/);
    // And it must be conditional on actually leaving ssh, not unconditional
    // (stopping on every switch would kill a tunnel the user still needs).
    expect(body).toMatch(/existing\.mode\s*===\s*"ssh"/);
    expect(body).toMatch(/mode\s*!==\s*"ssh"/);
  });

  it("set-connection-config is otherwise unchanged (still persists mode + url)", () => {
    const body = handlerBody("set-connection-config");
    expect(body).toMatch(/setConnectionConfig\(/);
    expect(body).toMatch(/resolveConnectionApiKeyUpdate\(/);
  });

  it("the manual stop-tunnel channel still exists", () => {
    expect(mainSrc).toMatch(/"stop-ssh-tunnel"/);
    expect(handlerBody("stop-ssh-tunnel")).toMatch(/stopSshTunnel\(\)/);
  });
});

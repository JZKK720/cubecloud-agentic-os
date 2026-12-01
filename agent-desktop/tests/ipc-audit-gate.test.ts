// Guard: every IPC channel is categorized by the audit script.
//
// Root cause this guards against: `scripts/audit-smoke-safe.cjs` compares
// each `ipcRenderer.invoke("...")` channel against three lists
// (readOnly / inStaging / excluded) and prints the difference as
// "Unknown / not categorized". It used to print that count and exit 0
// regardless, so channels could ship uncategorised forever — 7 had
// accumulated (2 XERJ + 5 device-grant credential channels) before anyone
// noticed the gate had stopped meaning anything.
//
// This test makes the count load-bearing: it runs the script and asserts
// both a zero exit code and a zero unknown count.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { join } from "path";

const ROOT = join(__dirname, "..");

function runAudit(): { status: number; stdout: string } {
  try {
    const stdout = execFileSync(
      process.execPath,
      [join(ROOT, "scripts/audit-smoke-safe.cjs")],
      { cwd: ROOT, encoding: "utf-8" },
    );
    return { status: 0, stdout };
  } catch (err) {
    const e = err as { status?: number; stdout?: string };
    return { status: e.status ?? 1, stdout: e.stdout ?? "" };
  }
}

describe("IPC audit gate", () => {
  it("categorizes every IPC channel and exits 0", () => {
    const { status, stdout } = runAudit();

    const unknownMatch = stdout.match(/Unknown \/ not categorized:\s*(\d+)/);
    expect(unknownMatch, "audit script must report the unknown count").not.toBeNull();
    expect(Number(unknownMatch?.[1])).toBe(0);
    expect(status, `audit script exited ${status}:\n${stdout}`).toBe(0);
  });
});

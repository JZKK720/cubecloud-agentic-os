import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, it } from "vitest";

const requireCjs = createRequire(import.meta.url);
const stack = requireCjs(
  join(__dirname, "..", "..", "scripts", "agentic-os-stack.cjs"),
) as {
  parseCli: (args: string[]) => { action: string; mode: string | null };
};

it("exposes the supported operator commands", () => {
  expect(stack.parseCli(["up", "core"])).toEqual({
    action: "up",
    mode: "core",
  });
  expect(stack.parseCli(["up", "full"])).toEqual({
    action: "up",
    mode: "full",
  });
  expect(stack.parseCli(["status"])).toEqual({
    action: "status",
    mode: null,
  });
});

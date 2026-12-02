#!/usr/bin/env node
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");

function usage() {
  return [
    "Usage: node scripts/agentic-os-stack.cjs <action> [core|full]",
    "Actions: up, down, status",
  ].join("\n");
}

function parseCli(args) {
  const action = args[0];
  const mode = args[1] ?? null;
  if (action === "status") {
    if (mode !== null) throw new Error("status does not accept a mode");
    return { action, mode: null };
  }
  if (!["up", "down"].includes(action)) {
    throw new Error(usage());
  }
  if (action === "down" && mode === null) {
    return { action, mode: null };
  }
  if (!["core", "full"].includes(mode)) throw new Error(usage());
  return { action, mode };
}

async function main() {
  const parsed = parseCli(process.argv.slice(2));
  console.log(JSON.stringify(parsed));
  return 0;
}

module.exports = { parseCli, usage, REPO_ROOT };
if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(`[stack] ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    });
}

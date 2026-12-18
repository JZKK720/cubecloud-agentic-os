const fs = require("fs");
const content = fs.readFileSync("src/preload/index.ts", "utf8");
const matches = [...content.matchAll(/ipcRenderer\.invoke\("([a-z][a-z0-9-]+)"/g)].map((m) => m[1]);
const unique = [...new Set(matches)].sort();

const readOnly = [
  "check-install", "check-openclaw", "verify-install",
  "get-app-version", "get-locale", "get-connection-config",
  "is-remote-mode", "is-remote-only-mode", "get-hermes-version",
  "refresh-hermes-version",
  "get-hermes-home", "get-env", "get-config", "get-model-config",
  "get-platform-enabled", "get-design-dials", "get-toolsets",
  "get-credential-pool", "get-api-server-key-status",
  "list-bundled-skills", "list-installed-skills",
  "list-profiles", "list-sessions", "list-cached-sessions",
  "list-cron-jobs", "list-models", "list-mcp-servers",
  "list-runtime-providers", "list-task-orchestrators",
  // Read-only: both return adapter state without mutating anything.
  // `list-managed-apps` calls each adapter's discover() (a network probe);
  // the two probes below likewise only ask an endpoint whether it answers.
  "list-managed-apps", "probe-local-llm", "probe-mcp-server",
  "list-bundled-schemas", "schemas-get-active-id", "schemas-list-bundled", "schemas-get-active",
  "get-skill-content", "get-desktop-bundled-skill-path",
  "get-session-messages", "read-memory", "read-soul",
  "read-media-file", "media-file-exists",
  "wiki-get-status", "wiki-read-index", "wiki-read-log",
  "wiki-list-sources", "wiki-read-schema", "wiki-read-page",
  "search-sessions",
  "everos-ping", "everos-list-recent", "everos-get-config", "everos-search",
  "codegraph-runtime-status", "codegraph-cli-status",
  "codegraph-runtime-stats", "codegraph-runtime-impact",
  "codegraph-runtime-search",
  "everos-sidecar-status", "everos-sidecar-log-tail",
  "headroom-get-config", "headroom-ping", "headroom-stats",
  "headroom-sidecar-status", "headroom-sidecar-log-tail",
  "headroom-mcp-status", "headroom-mcp-log-tail",
  "headroom-learn-last-report",
  "ironclaw-probe", "ironclaw-models",
  "probe-local-model-health", "scan-local-servers",
  "agent-reach-probe", "auto-discovery-scan",
  "kanban-list-boards", "kanban-current-board", "kanban-list-tasks", "kanban-get-task",
  "plans-list", "plans-get", "plans-parse",
  "knowledge-list", "knowledge-get", "knowledge-search", "knowledge-sources",
  "schemas-infer-type", "synthesis-build",
  "learnings-search", "learnings-stats", "learnings-file-info", "learnings-find-stale", "learnings-read",
  "retro-build-context", "triage-items", "triage-recent-sessions", "handoff-build",
  "careful-check", "careful-is-destructive", "careful-find-in-body",
  "autoplan-build-briefs",
  "convert-file-to-markdown", "is-markitdown-available",
  "discover-memory-providers", "discover-agent-clis", "discover-docker-runtimes",
  "discover-browser-harness", "browser-harness-doctor",
  "officecli-status",
  "gbrain-probe", "graphify-discover", "graphify-version",
  "handy-detect", "eval-run",
  "list-all-outputs", "list-thread-outputs",
  "read-file", "read-directory", "read-image-file", "read-logs",
  "gateway-status",
  // ── V2.10.80 workspace-console + governance-relay family ─────────
  // These shipped with module + IPC + preload but were never added to
  // this categorisation, so the audit reported them as "unknown" and
  // lost its ability to spot a genuinely unwired new channel. Read-only
  // = no side effects on the operator's machine or the workspace.
  "list-vault-files", "read-vault-file", "search-vault",
  "approval-list", "approval-has-pending",
  "decision-audit-path",
  "get-swarm-messages", "list-swarm-agents",
  "laya-probe",
  "openviking-probe", "weknora-probe", "xerj-probe", "xerj-probe-configured",
  "xerj-config-read",
  "openviking-config-read", "openviking-config-probe",
  "workspace-agents-list", "workspace-console-url",
  "workspace-audit-list",
  "workspace-governance-elicitations", "workspace-governance-surfaces",
  // Foundry reads: docker inspect + volume list + four REST GETs.
  "helix-foundry-inspect", "helix-foundry-inventory",
  "foundry-workspaces", "foundry-ontologies", "foundry-connector-kinds", "foundry-get",
  "workspace-probe", "workspace-probe-url",
  "workspace-credential-status",
  "workspace-provision-fingerprint",
  "workspace-sessions-list",
  "workspace-supervisor-log-tail", "workspace-supervisor-status",
  "workspace-lifecycle-inspect", "workspace-lifecycle-status",
  "workspace-helix-mcp-status",
  "workspace-openviking-mcp-status",
];

const roundTrip = [
  { channel: "get-locale", setChannel: "set-locale", setArgs: ["en"], restoreArgs: ["en"] },
];

const inStaging = [
  "everos-sidecar-start", "everos-sidecar-stop", "everos-sidecar-restart", "everos-sidecar-clear-logs",
  "everos-flush",
  "knowledge-tool-manifest",
  "laya-mcp-registration",
  // Moo Tasks sidecar lifecycle — process-spawning, so never read-only.
  "moo-tasks-sidecar-status", "moo-tasks-sidecar-log-tail", "moo-tasks-sidecar-clear-logs",
  "moo-tasks-sidecar-start", "moo-tasks-sidecar-stop", "moo-tasks-sidecar-restart",
  "headroom-sidecar-start", "headroom-sidecar-stop", "headroom-sidecar-restart", "headroom-sidecar-clear-logs",
  "headroom-mcp-start", "headroom-mcp-stop", "headroom-mcp-restart", "headroom-mcp-clear-logs",
  "headroom-save-config", "headroom-compress", "headroom-retrieve",
  "headroom-learn-run", "headroom-learn-stop", "headroom-learn-commit", "headroom-learn-apply", "headroom-learn-revert",
  "codegraph-runtime-open", "codegraph-runtime-close",
  // Foundry lifecycle — starts/stops Docker services, so never read-only.
  "helix-foundry-start", "helix-foundry-stop",
  "handy-toggle", "handy-cancel",
  "voice-transcribe", "voice-synthesize",
  "skill-install-git",
  "discover-codebase-memory", "discover-last30days", "list-codebase-memory-projects",
  // ── V2.10.80 mutating family (never categorized) ──────────────────
  // Side-effect channels: vault writes, the human approval verdict, the
  // swarm lifecycle, DM2 decision slots, and the workspace process /
  // provision writes. They are categorised here because the audit's job
  // is to spot a channel that is NOT accounted for — not to assert that
  // a mutating channel is safe to smoke unattended.
  "add-vault-file", "update-vault-file", "delete-vault-file",
  "approval-create", "approval-approve", "approval-deny",
  "clear-swarm",
  "create-swarm-subagent", "terminate-swarm-agent",
  "agent-bundle-promote",
  "decision-prescreen-approval", "decision-triage-skill",
  "workspace-provision-env",
  "workspace-supervisor-start", "workspace-supervisor-stop",
  "workspace-lifecycle-adopt", "workspace-lifecycle-start",
  "workspace-lifecycle-stop", "workspace-lifecycle-restart",
  "workspace-helix-mcp-register",
  "workspace-openviking-mcp-register",
  // MCP config.yaml writes — side effects on the operator's profile.
  "register-xerj-mcp", "xerj-config-save", "openviking-config-save",
  // Device-grant credential lifecycle (RFC 8628). The token never crosses
  // the IPC boundary, but each verb does mutate the credential store.
  "workspace-device-authorize", "workspace-device-poll", "workspace-device-poll-cancel",
  "workspace-credential-refresh", "workspace-credential-sign-out",
];

const seen = new Set(readOnly);
const excluded = [
  "oauth-login", "oauth-login-cancel", "discover-provider-models",
  "test-remote-connection", "diagnose-remote-connection",
  "test-ssh-connection", "diagnose-ssh-connection",
  "is-ssh-tunnel-active", "start-ssh-tunnel", "stop-ssh-tunnel",
  "start-install", "run-hermes-update", "run-hermes-doctor",
  "run-hermes-backup", "run-hermes-dump", "run-hermes-import",
  "run-claw-migrate", "codegraph-install-cli", "codegraph-setup-hermes",
  "install-skill", "uninstall-skill", "codegraph-init-project",
  "codegraph-build-context", "codegraph-export-ua-graph", "codegraph-project-status",
  "start-gateway", "stop-gateway", "send-message", "abort-chat",
  "check-for-updates", "download-update", "install-update",
  "delete-session", "update-session-title", "remove-model", "update-model",
  "remove-memory-entry", "update-memory-entry", "set-credential-pool",
  "add-credential-pool-entry", "write-user-profile", "write-soul", "reset-soul",
  "add-memory-entry", "set-env", "set-config", "set-active-profile",
  "create-profile", "delete-profile", "create-cron-job", "remove-cron-job",
  "pause-cron-job", "resume-cron-job", "trigger-cron-job",
  "kanban-create-task", "kanban-switch-board", "kanban-create-board",
  "kanban-remove-board", "kanban-archive-task", "kanban-assign-task",
  "kanban-block-task", "kanban-comment-task", "kanban-complete-task",
  "kanban-dispatch-once", "kanban-reclaim-task", "kanban-specify-task", "kanban-unblock-task",
  "set-platform-enabled", "set-design-dials", "set-toolset-enabled",
  "set-model-config", "set-connection-config", "set-ssh-config",
  "set-mcp-server-enabled", "wiki-write-page", "wiki-write-index",
  "wiki-bootstrap", "wiki-append-log", "wiki-ingest-file-as-markdown",
  "stage-attachment", "clear-staged-attachments", "save-media-file",
  "show-media-menu", "everos-add-memory", "everos-save-config",
  "add-mcp-server", "remove-mcp-server", "add-model",
  "retro-summarize", "retro-commit", "retro-export",
  "handoff-save", "handoff-build-and-save",
  "learnings-append", "learnings-clear", "learnings-export",
  "plans-delete", "plans-dispatch", "plans-save",
  "select-folder", "open-data-folder", "open-external",
  "open-file-in-editor", "copy-to-clipboard",
  "adopt-hermes-home", "validate-hermes-home", "inspect-install-target",
  "quit-app", "generate-api-server-key",
  "ironclaw-dispatch",
  "run-runtime-provider-action",
  // OfficeCLI spawns the installed binary and can write .docx/.xlsx/.pptx.
  "officecli-run", "officecli-view",
  "schemas-set-active",
  "sync-session-cache",
  "set-locale",
  "ensure-thread-output-dir", "clear-thread-outputs",
  ...roundTrip.map((r) => r.setChannel),
  ...inStaging,
];
const unknown = unique.filter((c) => !seen.has(c) && !excluded.includes(c));

console.log("Read-only channels:", readOnly.length);
console.log("Round-trip channels:", roundTrip.length);
console.log("In-staging channels:", inStaging.length);
console.log("Total safe:", readOnly.length + roundTrip.length + inStaging.length);
console.log("Unknown / not categorized:", unknown.length);
if (unknown.length) {
  console.log("---");
  for (const ch of unknown) console.log(" ??", ch);
  // Fail the gate. A channel that is neither categorized nor explicitly
  // excluded means either (a) a new IPC channel shipped without its
  // preload/main wiring being reviewed, or (b) an existing one drifted.
  // Silently reporting and exiting 0 is what let 7 channels go
  // uncategorized without anyone noticing.
  console.log(
    "\n❌ IPC audit failed — categorize the channels above in " +
      "scripts/audit-smoke-safe.cjs (readOnly / inStaging / excluded).",
  );
  process.exitCode = 1;
} else {
  console.log("✅ every IPC channel is categorized.");
}

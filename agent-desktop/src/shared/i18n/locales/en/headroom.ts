// Source-of-truth Headroom screen strings.
// Every other locale falls back to these when its own copy is missing,
// so other locales can ship English copy pending native review without
// leaving operators with empty UI.

export default {
  // V2.10.44 — form-validation and runtime errors raised
  // in the Headroom screen. Prior versions hardcoded these
  // strings in Headroom.tsx, so the Chinese locale saw
  // English toast messages.
  errorChooseProjectFolder: "Choose a project folder first.",
  errorPickOneProposal: "Pick at least one proposal to commit.",
  errorHeadroomLearnFailed: "headroom learn failed.",

  // Screen chrome. Headroom has always asked for these keys; the namespace
  // only ever defined quickStart, so every other string on the panel reached
  // the DOM as the literal key text ("headroom.sidecar.title").
  eyebrow: "Context compression",
  title: "Headroom",
  summary:
    "Measure and compress what the agent sends upstream. Audit mode reports the savings without rewriting requests; optimize mode applies the transforms.",

  config: {
    title: "Connection",
    body: "Where the Headroom proxy listens and how it authenticates. The key is stored in the local profile only.",
    baseUrl: "Base URL",
    apiKey: "API key",
    mode: "Mode",
    edit: "Edit connection",
    cancel: "Cancel",
    save: "Save",
  },

  health: {
    title: "Proxy health",
    reachable: "Reachable",
    probing: "Checking…",
    unreachable: "Not reachable",
  },

  stats: {
    title: "Savings",
    requests: "Requests",
    tokensSaved: "Tokens saved",
    avgSavings: "Average savings",
    ccrEntries: "Cache entries",
    uptime: "Uptime",
  },

  sidecar: {
    title: "Local sidecar",
    body: "Managed process listening on {{baseUrl}}.",
    reason: "Reason",
    lastError: "Last error",
    pid: "PID",
    port: "Port",
    mode: "Mode",
    crashCount: "Crashes",
    uptime: "Uptime",
    start: "Start",
    stop: "Stop",
    restart: "Restart",
    refreshLogs: "Refresh logs",
    clearLogs: "Clear logs",
    logsSummary: "Log tail ({{count}} lines)",
  },

  compress: {
    title: "Compression test",
    body: "Paste a real request, log or code bundle to see what Headroom would save before you enable it.",
    input: "Input",
    placeholder: "Paste a log, a code file, or a full request body…",
    run: "Run test",
    compressing: "Compressing…",
    compressed: "Compressed output",
    tokensBefore: "Before",
    tokensAfter: "After",
    saved: "saved",
  },

  retrieve: {
    title: "Cache lookup",
    body: "Fetch a previously compressed payload by its cache key.",
    key: "Cache key",
    run: "Retrieve",
    retrieving: "Retrieving…",
    notFound: "No entry stored under that key.",
  },

  learn: {
    title: "Learn",
    body: "Mine past sessions for repeated context and propose compressions. Nothing is rewritten until you commit a proposal.",
    projectPath: "Project",
    model: "Model",
    agent: "Agent",
    targets: "Targets",
    run: "Run learn",
    running: "Learning…",
    stop: "Stop",
    reportSummary: "{{sessionCount}} sessions, {{proposalCount}} proposals, {{durationSec}}s",
    noProposals: "No compressible context found in those sessions.",
    commit: "Commit {{count}} proposals",
    committing: "Committing…",
    apply: "Apply",
    applying: "Applying…",
    revert: "Revert",
    reverting: "Reverting…",
    diffSummary: "{{count}} files changed",
    rawOutput: "Raw output",
  },

  quickStart: {
    title: "Quick start",
    body:
      "Start in audit mode, verify savings with the compression test, then switch to optimize once the proxy is healthy and the results look right.",
    step1: "Point the Base URL at a running Headroom proxy or start the local sidecar below.",
    step2: "Keep the mode on audit first so Headroom measures before it rewrites requests.",
    step3: "Test a real log or code bundle before enabling Headroom in a daily workflow.",
    currentTarget: "Current target: {{url}}",
    notReachable:
      "Headroom is not reachable yet. Start the sidecar or edit the Base URL first.",
    startSidecar: "Start local sidecar",
    editConnection: "Edit connection",
    copyInstall: "Copy install command",
    copyCommand: "Copy command",
    installHint:
      "Run this in a terminal to install the Headroom runtime. The desktop does not install it for you.",
    installCommand: "pip install \"headroom-ai[all]\"",
    firstRunTitle: "First-time setup",
    firstRunBody:
      "Headroom is a local context-compression proxy. Pick a mode to get started.",
    modeAudit: "Audit",
    modeAuditHint: "Measure only — no request rewrites.",
    modeOptimize: "Optimize",
    modeOptimizeHint: "Apply transforms once savings look right.",
    dismiss: "Hide this card",
    reset: "Reset quick start",
    collapsedSummary:
      "Quick start hidden. Open it any time to re-run the audit → test → optimize walkthrough.",
    switchToOptimize:
      "Savings look good. Switch to optimize to actually compress requests.",
    switchingToOptimize: "Switching...",
    switchMode: "Switch to optimize",
    learnWhy: "Why this matters",
    learnWhyBody:
      "In audit mode Headroom measures savings but never rewrites requests. In optimize mode it applies the transforms. Start in audit, validate, then switch.",
  },
} as const;

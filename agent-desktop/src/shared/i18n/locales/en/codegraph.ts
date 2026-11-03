// Source-of-truth CodeGraph screen strings.
// The screen shipped asking for `codegraph.*` before the namespace existed, so
// every heading, action label and empty state rendered as its raw key.

export default {
  eyebrow: "Code intelligence",
  title: "CodeGraph",
  summary:
    "Index a repository so the agent can answer questions about structure, symbols and call paths instead of guessing from open files.",

  runtime: "Runtime",
  build: "Build index",
  building: "Building…",
  addRepo: "Add repository",
  contextBundle: "Build context bundle",
  contextBundleHint:
    "Pack the indexed graph into a compressed bundle the agent can read in one pass.",
  promptPlaceholder: "Ask the graph about this repository…",

  reposTitle: "Indexed repositories",
  repos: {
    empty: "No repository indexed yet.",
  },

  // The embedded SDK panel asks for these at the top level, not under
  // `embedded.*`, so they are defined flat rather than nested.
  embeddedProjectOpen: "Project",
  embeddedOpenProject: "Open project",
  embeddedSdkVersion: "SDK",
  embeddedSearch: "Search the index",
  embeddedSearchHint:
    "Search runs against the local index; nothing leaves this machine.",
  embeddedSearchPlaceholder: "Find a symbol, file or call site…",
  embeddedSearchCta: "Search",

  cli: {
    missingTitle: "CodeGraph CLI not installed",
    missingBody:
      "The desktop does not install it for you. Install the CLI, then refresh to detect it.",
    install: "Install",
    installed: "Installed",
    setupHermes: "Point Hermes at it",
    version: "Version",
  },

  // Counts and labels rendered next to the graph summary.
  nodes: "Nodes",
  edges: "Edges",
  files: "Files",
};

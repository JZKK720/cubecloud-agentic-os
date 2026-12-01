// Bundled MCP server registry. Sourced from public MCP server lists
// and the project's own .mcp.json. This is a *bundled* registry —
// no network calls, no third-party dependency. The renderer filters
// the list client-side from a search input on the Mcp screen.
//
// Schema kept loose (string-literal `transport` instead of an enum)
// so future entries can add transports without a code change to the
// registry itself.

export interface BundledMcpServer {
  /** Stable identifier; also the name written to config.yaml. */
  name: string;
  /** Short human-readable title (English; the UI translates). */
  title: string;
  /** One-sentence description of what the server does. */
  description: string;
  /** Coarse category for grouping / filter. */
  category:
    | "developer"
    | "search"
    | "browser"
    | "data"
    | "memory"
    | "reasoning"
    | "productivity"
    | "media"
    | "utility";
  /** Transport advertised by the source. The user can still override
   *  on the add form. */
  transport: "http" | "stdio";
  /** HTTP URL for `http` transport, or shell command for `stdio`. */
  detail: string;
  /** Optional list of env-var keys the server typically needs. */
  envKeys?: string[];
  /** Optional hint shown beneath the detail in the search results. */
  hint?: string;
}

export const BUNDLED_MCP_SERVERS: BundledMcpServer[] = [
  // ── Developer / GitHub ───────────────────────────────
  {
    name: "github",
    title: "GitHub",
    description: "Search, read, and manage GitHub repositories, issues, and PRs.",
    category: "developer",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-github@2025.4.8",
    envKeys: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
    hint: "Requires a GitHub personal access token.",
  },
  {
    name: "gitlab",
    title: "GitLab",
    description: "Read GitLab projects, merge requests, and pipelines.",
    category: "developer",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-gitlab",
    envKeys: ["GITLAB_PERSONAL_ACCESS_TOKEN"],
  },
  {
    name: "filesystem",
    title: "Filesystem",
    description: "Read, write, and search files in a sandboxed directory.",
    category: "developer",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-filesystem",
    envKeys: ["FILESYSTEM_ALLOWED_DIRS"],
    hint: "Configure allowed directories to avoid the agent writing outside the project.",
  },
  {
    name: "git",
    title: "Git",
    description: "Read git history, diffs, and status without a working shell.",
    category: "developer",
    transport: "stdio",
    detail: "npx -y @cyanheads/git-mcp-server",
  },

  // ── Search ───────────────────────────────────────────
  {
    name: "brave-search",
    title: "Brave Search",
    description: "Web search via the Brave Search API.",
    category: "search",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-brave-search",
    envKeys: ["BRAVE_API_KEY"],
  },
  {
    name: "exa",
    title: "Exa",
    description: "Neural web search with content extraction.",
    category: "search",
    transport: "http",
    detail: "https://mcp.exa.ai/mcp",
  },
  {
    name: "context7",
    title: "Context7",
    description: "Up-to-date library docs and code examples.",
    category: "search",
    transport: "http",
    detail: "https://mcp.context7.com/mcp",
  },
  {
    // Meta's Astryx is a React design system, and this is its published MCP
    // endpoint — verified live: POST /mcp returns 200 with 9 tools (build,
    // component, discover, docs, hook, search, template, theme_list,
    // theme_targets). It serves design-system knowledge and scaffolding, not
    // file I/O, so it is a third-party hook rather than something we vendor.
    // MIT, so there is no licence to negotiate.
    name: "astryx",
    title: "Astryx (Meta)",
    description:
      "Meta's design-system knowledge over MCP: component lookup, theme generation, codemod and template build.",
    category: "developer",
    transport: "http",
    detail: "https://astryx.atmeta.com/mcp",
  },
  {
    name: "firecrawl",
    title: "Firecrawl",
    description:
      "Scrape, crawl, search, and extract web content for AI agents. Keyless tier available for scrape and search.",
    category: "search",
    transport: "stdio",
    detail: "npx -y firecrawl-mcp",
    envKeys: ["FIRECRAWL_API_KEY"],
    hint: "No API key required for basic scrape and search (keyless tier, rate-limited per IP). Set FIRECRAWL_API_KEY for crawl/extract, or FIRECRAWL_API_URL for self-hosted instances.",
  },
  {
    name: "kagi-summarizer",
    title: "Kagi Summarizer",
    description: "Privacy-respecting web search and page summarization via Kagi.",
    category: "search",
    transport: "http",
    // Kagi's public MCP is a hosted endpoint; there is no official npm
    // server (the old `@kagi-mcp/server` never existed on npm, and the
    // only look-alike had no repository). Users supply their own key.
    detail: "https://mcp.kagi.com/mcp",
    envKeys: ["KAGI_API_KEY"],
  },

  // ── Browser ──────────────────────────────────────────
  {
    name: "playwright",
    title: "Playwright",
    description: "Drive a real browser, take screenshots, click and type.",
    category: "browser",
    transport: "stdio",
    detail: "npx -y @playwright/mcp@0.0.69",
  },

  // ── Internet research (third-party) ───────────────────
  {
    name: "agent-reach",
    title: "Agent Reach",
    description:
      "Headless internet research across 13+ platforms (web, Twitter/X, Reddit, YouTube, Bilibili, XiaoHongShu, GitHub, RSS, and more).",
    category: "search",
    transport: "stdio",
    detail: "python -m agent_reach.integrations.mcp_server",
    hint: "Install with `pip install agent-reach[mcp]` in the environment that runs your agents. Only exposes a status tool; actual reads use upstream CLIs managed by Agent Reach.",
  },
  {
    name: "last30days",
    title: "Last 30 Days",
    description:
      "AI-agent-led research engine that aggregates what people are saying about any topic across the last 30 days, scored by engagement. Zero pip dependencies, Python 3.12+ stdlib only. Sources: Reddit, HN, YouTube, GitHub, Polymarket, arXiv, Digg, StockTwits — all keyless.",
    category: "search",
    transport: "stdio",
    detail: "python3 .agents/skills/last30days/scripts/last30days.py",
    hint: "Clone the last30days-skill repo into .agents/skills/last30days/ and run the setup wizard. Zero API keys needed for core sources. Optional keys for X/Twitter, Perplexity, Brave, Exa.",
  },
  {
    name: "puppeteer",
    title: "Puppeteer",
    description: "Browser automation with Chrome DevTools Protocol.",
    category: "browser",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-puppeteer",
  },

  // ── Data / databases ────────────────────────────────
  {
    name: "sqlite",
    title: "SQLite",
    description: "Query and inspect local SQLite databases.",
    category: "data",
    transport: "stdio",
    detail: "npx -y @mokei/mcp-sqlite",
  },
  {
    name: "postgres",
    title: "PostgreSQL",
    description: "Read-only query access to a PostgreSQL database.",
    category: "data",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-postgres",
    envKeys: ["POSTGRES_URL"],
  },
  {
    name: "redis",
    title: "Redis",
    description: "Inspect and modify keys in a Redis instance.",
    category: "data",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-redis",
    envKeys: ["REDIS_URL"],
  },
  {
    name: "xerj",
    title: "XERJ",
    description:
      "Elasticsearch-compatible engine with local cluster health and index inventory.",
    category: "data",
    transport: "stdio",
    detail: "xerj mcp",
    hint: "Use one-click install to register `xerj mcp` with XERJ_URL from your saved XERJ settings.",
  },
  {
    name: "mongodb",
    title: "MongoDB",
    description: "Query MongoDB collections and aggregations.",
    category: "data",
    transport: "stdio",
    detail: "npx -y mongodb-mcp-server",
    envKeys: ["MONGODB_URI"],
  },

  // ── Memory / RAG ────────────────────────────────────
  {
    name: "memory",
    title: "Memory",
    description: "Persistent knowledge graph across sessions.",
    category: "memory",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-memory@2026.1.26",
  },
  {
    name: "knowledge-graph",
    title: "Knowledge Graph",
    description: "Read and write a small RDF-style knowledge graph.",
    category: "memory",
    transport: "stdio",
    // `@modelcontextprotocol/server-knowledge-graph` was removed from npm,
    // and the only remaining namesake (`mcp-knowledge-graph`) carries a
    // malware advisory (MAL-2025-47327) that Hermes' own MCP guard blocks.
    // Rather than ship a command that cannot start (or worse, one that
    // starts something malicious), this entry points at a binary the user
    // installs and controls themselves.
    detail: "mcp-knowledge-graph",
    hint: "No maintained npm package remains. Install a knowledge-graph MCP you trust and put its binary on PATH, then edit this command. The former npm namesake has a malware advisory.",
  },
  {
    name: "qdrant",
    title: "Qdrant",
    description: "Vector search against a Qdrant collection. Local-first: run Qdrant in Docker with no API key.",
    category: "memory",
    transport: "http",
    detail: "http://127.0.0.1:6333/mcp",
    hint: "Local: docker run -p 6333:6333 qdrant/qdrant — no API key needed. For Qdrant Cloud, replace the URL and set QDRANT_API_KEY.",
  },
  {
    name: "headroom",
    title: "Headroom (local)",
    description:
      "Local Headroom proxy exposed as an MCP server. Wraps the existing headroom-compress / headroom-retrieve / headroom-stats IPCs so an external agent (Claude Code, Codex, etc.) can read the same compression surface the desktop uses. The desktop supervises the subprocess; no external install required.",
    category: "memory",
    transport: "http",
    // Loopback default — the desktop supervisor binds this. Users
    // running the server on a different host would override the
    // URL via the add form's detail field. (Same convention the
    // knowledge-mcp surface uses for its self-hosted endpoint.)
    detail: "http://127.0.0.1:8788/mcp",
    envKeys: [],
    hint: "Start the server from the Headroom screen, then enable this entry to expose the same three tools to any MCP client (Claude Code, Codex CLI, etc.) that can reach 127.0.0.1:8788.",
  },
  {
    name: "codebase-memory",
    title: "Codebase Memory",
    description:
      "Graph-augmented code intelligence: index repositories into a knowledge graph, then search, trace call paths, query Cypher, and get architecture overviews. 14 MCP tools. Pure C binary, zero runtime dependencies.",
    category: "memory",
    transport: "stdio",
    detail: "npx -y codebase-memory-mcp",
    hint: "Install via install.sh / install.ps1, Scoop, Winget, or npm. The binary must be on PATH. No API key required — all indexing and queries run locally.",
  },

  // ── Reasoning ────────────────────────────────────────
  {
    name: "sequential-thinking",
    title: "Sequential Thinking",
    description: "Step-by-step reasoning with intermediate checkpoints.",
    category: "reasoning",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-sequential-thinking@2025.12.18",
  },

  // ── Productivity ─────────────────────────────────────
  {
    name: "slack",
    title: "Slack",
    description: "Read and post messages to Slack channels.",
    category: "productivity",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-slack",
    envKeys: ["SLACK_BOT_TOKEN", "SLACK_TEAM_ID"],
  },
  {
    name: "notion",
    title: "Notion",
    description: "Read and edit Notion pages and databases.",
    category: "productivity",
    transport: "stdio",
    detail: "npx -y @notionhq/notion-mcp-server",
    envKeys: ["NOTION_API_KEY"],
  },
  {
    name: "google-drive",
    title: "Google Drive",
    description: "Read and search files in Google Drive.",
    category: "productivity",
    transport: "stdio",
    detail: "npx -y @modelcontextprotocol/server-gdrive",
    envKeys: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  },
  {
    name: "linear",
    title: "Linear",
    description: "Read and update Linear issues and projects.",
    category: "productivity",
    transport: "http",
    // Linear's official MCP is a hosted endpoint (401 without a token),
    // not an npm package. The old `@modelcontextprotocol/server-linear`
    // was removed from npm.
    detail: "https://mcp.linear.app/mcp",
    envKeys: ["LINEAR_API_KEY"],
  },
  {
    name: "todoist",
    title: "Todoist",
    description: "Read and create Todoist tasks and projects.",
    category: "productivity",
    transport: "stdio",
    detail: "npx -y @doist/todoist-mcp",
    envKeys: ["TODOIST_API_TOKEN"],
  },

  // ── Media ────────────────────────────────────────────
  {
    name: "everart",
    title: "EverArt",
    description: "Generate images via EverArt's hosted models.",
    category: "media",
    transport: "http",
    detail: "https://mcp.everart.ai/mcp",
    envKeys: ["EVERART_API_KEY"],
  },

  // ── Utility ──────────────────────────────────────────
  {
    name: "fetch",
    title: "Fetch",
    description: "Generic HTTP fetch with HTML-to-Markdown conversion.",
    category: "utility",
    transport: "stdio",
    detail: "npx -y mcp-server-fetch-typescript",
  },
  {
    name: "time",
    title: "Time",
    description: "Get the current time and convert between timezones.",
    category: "utility",
    transport: "stdio",
    detail: "npx -y @guanxiong/mcp-server-time",
  },
  {
    name: "weather",
    title: "Weather",
    description: "Look up current weather and forecasts.",
    category: "utility",
    transport: "stdio",
    // `@modelcontextprotocol/server-weather` was removed from npm. No
    // official replacement exists, so this points at the user's own
    // binary rather than a package that 404s on first launch.
    detail: "mcp-weather",
    hint: "No maintained npm package remains. Install a weather MCP (or a free Open-Meteo-based server) and put its binary on PATH, then edit this command.",
    envKeys: ["WEATHER_API_KEY"],
  },
  {
    name: "calculator",
    title: "Calculator",
    description: "Evaluate arithmetic and basic math expressions.",
    category: "utility",
    transport: "stdio",
    detail: "npx -y mcp-calculator",
  },
  {
    name: "sentry",
    title: "Sentry",
    description: "Inspect Sentry issues and recent error events.",
    category: "developer",
    transport: "stdio",
    detail: "npx -y @sentry/mcp-server",
    envKeys: ["SENTRY_AUTH_TOKEN"],
  },

  // ── Security / Skill inspection ──────────────────────
  {
    name: "skillspector",
    title: "SkillSpector",
    description:
      "Security scanner for AI agent skills. Scans for 68 vulnerability patterns (prompt injection, data exfiltration, privilege escalation, MCP tool poisoning, etc.) before installing a skill. Returns a risk score (0-100) and safe-to-install verdict.",
    category: "developer",
    transport: "stdio",
    detail: "skillspector mcp",
    envKeys: ["SKILLSPECTOR_PROVIDER", "SKILLSPECTOR_MODEL"],
    hint: "Install with: pip install 'skillspector[mcp]'. Static analysis runs by default (no API key needed). Set SKILLSPECTOR_PROVIDER + provider credentials for the optional LLM semantic pass.",
  },

  // ── Knowledge base ───────────────────────────────────
  {
    name: "open-knowledge",
    title: "OpenKnowledge",
    description:
      "Markdown knowledge base with backlinks, link graph, and collaborative editing. Exposes write, search, wiki, research, discover, and links tools. Version-controlled via shadow git.",
    category: "memory",
    transport: "stdio",
    detail: "npx -y @inkeep/open-knowledge mcp",
    hint: "Run 'ok init' in your project first to scaffold the .ok/ directory. The MCP server auto-starts a per-project collaboration server on demand.",
  },

  // ── Persistent agent memory (gbrain) ─────────────────
  {
    name: "gbrain",
    title: "GBrain",
    description:
      "Postgres-native personal knowledge brain with 30+ MCP tools — hybrid search, synthesis, knowledge graph, cron-driven enrichment, and the dream cycle. Local-first via PGLite (zero-config, no Docker). The memory layer your agent stops being amnesiac with.",
    category: "memory",
    transport: "stdio",
    detail: "gbrain serve",
    hint: "Install with: bun install -g github:garrytan/gbrain. Initialize a local brain with: gbrain init --pglite --no-embedding. Verify with: gbrain doctor.",
  },

  // ── Local-first web intelligence (wigolo) ────────────
  {
    name: "wigolo",
    title: "Wigolo",
    description:
      "Local-first web intelligence — search, fetch, crawl, extract, and research. 10 MCP tools, no API keys needed for core tools. A free local complement to Firecrawl (paid).",
    category: "search",
    transport: "stdio",
    detail: "npx -y wigolo",
    hint: "No install needed — npx fetches on first run. No API keys required for core search/fetch tools.",
  },

  // ── Video intelligence (watch-skill) ─────────────────
  {
    name: "watch-skill",
    title: "Watch-Skill",
    description:
      "Video intelligence for agents — watch, remember, verify. 23 MCP tools for video analysis, transcription, OCR, and THE LOOP (browser/UI verification).",
    category: "media",
    transport: "stdio",
    detail: "watch-skill serve",
    envKeys: ["PYTHONUTF8"],
    hint: "Install with: uv tool install watch-skill. Requires Python 3.13+.",
  },

  // ── Agent loop infrastructure (loop-engineering) ────
  {
    name: "loop-engineering",
    title: "Loop Engineering",
    description:
      "Agent loop infrastructure — triage, constraints, budget, verification, minimal-fix. MCP server for designing, scaffolding, auditing, and operating repeatable agent loops. Complements loopy (loop content) with loop infrastructure.",
    category: "productivity",
    transport: "stdio",
    detail: "npx -y @cobusgreyling/loop-mcp-server",
    hint: "No install needed — npx fetches on first run. Pairs with the loopy skill for loop content authoring.",
  },

  // ── Office document automation (OfficeCLI) ──────────
  {
    name: "officecli",
    title: "OfficeCLI",
    description:
      "Create, read, edit, and render Word (.docx), Excel (.xlsx), and PowerPoint (.pptx) documents — no Office installation required. Single binary with built-in HTML/PNG rendering engine, 350+ Excel formulas, template merge, pivot tables, and live preview. The write-side complement to markitdown's read-side conversion.",
    category: "productivity",
    transport: "stdio",
    detail: "officecli mcp",
    envKeys: ["OFFICECLI_BIN"],
    hint: "Install from https://github.com/iOfficeAI/OfficeCLI or: npm install -g @officecli/officecli. Self-contained binary, no .NET runtime needed.",
  },

  // ── Knowledge graph (graphify) ───────────────────────
  {
    name: "graphify",
    title: "Graphify",
    description:
      "Turn any folder (code, docs, papers, images) into a navigable concept knowledge graph with community detection. Finds cross-document connections you'd never think to ask about. Outputs: interactive HTML, GraphRAG JSON, GRAPH_REPORT.md, COPILOT_CONTEXT.md. Complements CodeGraph (code AST) with semantic concept graphs.",
    category: "data",
    transport: "stdio",
    detail: "graphify . --mcp",
    hint: "Install with: uv tool install 'graphifyy[mcp]'. Then run 'graphify <path>' to build a graph, or add as MCP server for agent-accessible graph queries.",
  },
];

/** Filter the bundled registry against a free-text query. Matches
 *  name, title, description, and category. */
export function searchBundledMcpServers(
  query: string,
): BundledMcpServer[] {
  const q = query.trim().toLowerCase();
  if (!q) return BUNDLED_MCP_SERVERS;
  return BUNDLED_MCP_SERVERS.filter((s) => {
    return (
      s.name.toLowerCase().includes(q) ||
      s.title.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      s.category.toLowerCase().includes(q)
    );
  });
}

/** Validate a user-supplied URL or stdio command. Returns null when
 *  the value looks acceptable; otherwise an error message. */
export function validateMcpDetail(
  transport: "http" | "stdio" | "sse",
  detail: string,
): string | null {
  const trimmed = detail.trim();
  if (!trimmed) return "empty";
  if (trimmed.length > 2048) return "tooLong";
  if (transport === "http" || transport === "sse") {
    // Both remote transports need an http(s) endpoint. `sse` is the
    // legacy streaming transport that fastapi-mcp and most Python MCP
    // servers expose (e.g. DataFlow's http://host:8000/mcp).
    if (!/^https?:\/\//i.test(trimmed)) return "httpScheme";
    return null;
  }
  // stdio: require a known binary prefix. Bare arguments are not
  // accepted because they don't tell the agent which runtime to use.
  if (!/^(npx|node|python|python3|bun|uv|pipx)\b/i.test(trimmed)) {
    return "stdioPrefix";
  }
  return null;
}

/** Check if a registry entry is a one-click install candidate.
 *  One-click = no env keys required AND uses npx (auto-fetches on
 *  first run, no manual install step). Servers that need API keys,
 *  pip installs, or custom binaries still go through the add form
 *  so the user can supply credentials. */
export function isOneClickInstall(entry: BundledMcpServer): boolean {
  if (entry.name === "xerj") return true;
  const needsEnvKeys = (entry.envKeys?.length ?? 0) > 0;
  const usesNpx = /^npx\b/i.test(entry.detail.trim());
  return !needsEnvKeys && usesNpx;
}

/** Filter the bundled registry by category. Returns all entries when
 *  category is null/empty. */
export function filterByCategory(
  category: string | null,
): BundledMcpServer[] {
  if (!category) return BUNDLED_MCP_SERVERS;
  return BUNDLED_MCP_SERVERS.filter((s) => s.category === category);
}

/** The distinct categories present in the bundled registry, in
 *  display order. Used for the filter chips on the MCP screen. */
export const MCP_CATEGORIES: BundledMcpServer["category"][] = [
  "developer",
  "search",
  "browser",
  "data",
  "memory",
  "reasoning",
  "productivity",
  "media",
  "utility",
];

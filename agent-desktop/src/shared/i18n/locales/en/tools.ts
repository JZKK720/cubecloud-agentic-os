export default {
  title: "Tools",
  subtitle:
    "Enable or disable the toolsets your agent can use during conversations",
  empty: "No toolsets available",
  emptyHint: "Toolsets will appear here once the gateway is running.",
  web: {
    label: "Web Search",
    description: "Search the web and extract content from URLs",
  },
  browser: {
    label: "Browser",
    description: "Navigate, click, type, and interact with web pages",
  },
  terminal: {
    label: "Terminal",
    description: "Execute shell commands and scripts",
  },
  file: {
    label: "File Operations",
    description: "Read, write, search, and manage files",
  },
  code_execution: {
    label: "Code Execution",
    description: "Execute Python and shell code directly",
  },
  vision: { label: "Vision", description: "Analyze images and visual content" },
  image_gen: {
    label: "Image Generation",
    description: "Generate images with DALL-E and other models",
  },
  tts: { label: "Text-to-Speech", description: "Convert text to spoken audio" },
  skills: {
    label: "Skills",
    description: "Create, manage, and execute reusable skills",
  },
  memory: {
    label: "Memory",
    description: "Store and recall persistent knowledge",
  },
  session_search: {
    label: "Session Search",
    description: "Search across past conversations",
  },
  clarify: {
    label: "Clarifying Questions",
    description: "Ask the user for clarification when needed",
  },
  delegation: {
    label: "Delegation",
    description: "Spawn sub-agents for parallel tasks",
  },
  cronjob: {
    label: "Cron Jobs",
    description: "Create and manage scheduled tasks",
  },
  moa: {
    label: "Mixture of Agents",
    description: "Coordinate multiple AI models together",
  },
  todo: {
    label: "Task Planning",
    description: "Create and manage to-do lists for complex tasks",
  },
  file_to_markdown: {
    label: "File to Markdown",
    description:
      "Convert dropped files (PDF, DOCX, PPTX, image, HTML, …) to clean Markdown for the agent to ingest.",
  },
  mcpServers: "MCP Servers",
  mcpDescription:
    "Model Context Protocol servers configured in config.yaml. Manage via <code>hermes mcp add/remove</code> in the terminal.",
  http: "HTTP",
  stdio: "stdio",
  disabled: "disabled",
  panels: {
    gbrain: {
      title: "GBrain (Persistent Memory)",
      subtitle:
        "Postgres-native personal knowledge brain with 30+ MCP tools — hybrid search, synthesis, knowledge graph, and the dream cycle. Local-first via PGLite (zero-config, no Docker). The memory layer your agent stops being amnesiac with.",
      healthy: "Healthy",
      unhealthy: "Unhealthy",
      notInstalled:
        'GBrain is not installed. Install with: <code>bun install -g github:garrytan/gbrain</code> then initialize with <code>gbrain init --pglite --no-embedding</code>.',
    },
    browserHarness: {
      title: "Browser Harness + Browser Use",
      subtitle:
        "LLM-driven browser automation via Chrome DevTools Protocol. The agent opens pages, clicks, types, fills forms, extracts data, and QA-tests websites. browser-harness is the thin CDP connector; browser-use is the agent brain. Pairs with agent-reach (research) and watch-skill (video verification) for full web capability.",
      installed: "Installed",
      doctorOk: " — doctor: OK",
      doctorIssues: " — doctor: issues found",
      doctorNotRun: " — doctor: not run",
      hint: 'Add browser-use as an MCP server: search "browser-use" in the MCP screen. Set BU_CDP_URL in Settings to connect to your Chrome via CDP.',
      notInstalled:
        'Browser Harness is not installed. Install with: <code>uv tool install browser-harness</code> (Python 3.12+). Then enable remote debugging in Chrome via <code>chrome://inspect/#remote-debugging</code>.',
    },
    officecli: {
      title: "OfficeCLI (Office Document Automation)",
      subtitle:
        "Create, read, edit, and render Word (.docx), Excel (.xlsx), and PowerPoint (.pptx) documents — no Office installation required. Single binary with built-in HTML/PNG rendering, 350+ Excel formulas, template merge, and pivot tables. The write-side complement to markitdown's read-side conversion. Available as an MCP server in the MCP screen.",
      installed: "Installed",
      hint: 'Add as an MCP server: search "officecli" in the MCP screen. The agent can create, edit, and render Office documents via CLI or MCP.',
      notInstalled:
        'OfficeCLI is not installed. Install with: <code>npm install -g @officecli/officecli</code> or download from <code>https://github.com/iOfficeAI/OfficeCLI</code>. Single binary, no .NET runtime needed.',
    },
    graphify: {
      title: "Graphify (Concept Knowledge Graph)",
      subtitle:
        "Turn any folder (code, docs, papers, images) into a navigable concept knowledge graph with community detection. Finds cross-document connections you'd never think to ask about. Complements CodeGraph (code AST structure) with semantic concept graphs across documents. Outputs: interactive HTML, GraphRAG JSON, audit report. Available as an MCP server for agent-accessible graph queries.",
      installed: "Installed",
      hint: 'Add as an MCP server: search "graphify" in the MCP screen. Run <code>graphify &lt;path&gt;</code> to build a graph, then query with <code>graphify query "&lt;question&gt;"</code>.',
      notInstalled:
        "Graphify is not installed. Install with: <code>uv tool install 'graphifyy[mcp]'</code> (Python 3.12+).",
    },
    foundry: {
      title: "Helix Foundry (data ontology)",
      subtitle:
        "Optional. Connects your databases and documents into one ontology, traces every value back to its source row or quote, and answers questions with citations. Opt-in — it is never started for you and never reached from a chat turn.",
      running: "Running, image pinned",
      unpinned:
        "Running on an image that is not the pinned one — verify before use",
      noDocker: "Docker is not available",
      stopped: "Not running",
      probing: "probing…",
      ontologies: "Ontologies",
      connectors: "connectors available",
      dataBlocked: "Not readable",
      hint: "Start it with <code>docker compose -f agent-desktop/resources/foundry/compose.yaml up -d --wait</code>. It publishes the site, the S3 store and the REST API on loopback only; <code>down -v</code> deletes stored connector credentials.",
    },
    laya: {
      subtitle:
        "Local System-1 decision engine — typed choice/score/noul decisions with confidence and abstention, exposed to the console via MCP.",
      ready: "Ready",
      broken: "Installed but version probe failed",
    },
    governance: {
      title: "Workspace governance",
      subtitle:
        "Policy registry, scheduled tasks, and sharing from the AI Workspace — the console's governance view. Approval verdicts are delivered by you, to the workspace's resolve endpoint.",
      unavailable: "Governance surfaces not reachable",
      visible: "Visible",
    },
    discovered: {
      title: "Discovered tools",
      subtitle:
        "Installed separately. The desktop detects them and hands their binary to the runtime; it does not supervise or bundle them.",
      probing: "probing…",
    },
    openviking: {
      reachable: "Reachable",
      unreachable: "Not reachable",
    },
    weknora: {
      reachable: "Reachable",
      unreachable: "Not reachable",
    },
    xerj: {
      subtitle:
        "Search/index engine surface. The console can probe cluster health and register `xerj mcp` for one-click MCP use.",
      reachable: "Reachable",
      unreachable: "XERJ not reachable",
      installMcp: "Install",
    },
  },
  agentReachTitle: "Internet Capabilities (Agent-Reach)",
  agentReachSubtitle:
    "Agent-Reach gives your runtime agent internet access: Twitter, Reddit, YouTube, GitHub, RSS, web search and more. Install it on the gateway machine with: python -m pip install --user git+https://github.com/Panniantong/Agent-Reach.git",
  agentReachInstalled: "Installed",
  agentReachNotInstalled:
    "Agent-Reach is not installed. The runtime agent does not have internet capability tools.",
  agentReachScanning: "Scanning...",
  agentReachRefresh: "Refresh",
  workspace: {
    subtitle:
      "The AI Workspace front interface. The Agentic OS console attaches, supervises and governs it; chat and files stay in the workspace itself.",
    start: "Start",
    stop: "Stop",
    probing: "Probing...",
    reachable: "Reachable",
    unreachable: "AI Workspace not reachable on",
    attachedAt: "Attached at",
  },
} as const;

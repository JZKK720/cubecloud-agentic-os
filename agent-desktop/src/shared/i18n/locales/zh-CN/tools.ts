// zh-CN — tools
export default {
  title: "工具",
  subtitle: "启用或禁用代理在对话期间可使用的工具集",
  web: {
    label: "网络搜索",
    description: "搜索网页并提取 URL 内容"
  },
  browser: {
    label: "浏览器",
    description: "浏览、点击、输入并与网页交互"
  },
  terminal: {
    label: "终端",
    description: "执行 shell 命令和脚本"
  },
  file: {
    label: "文件操作",
    description: "读取、写入、搜索和管理文件"
  },
  code_execution: {
    label: "代码执行",
    description: "直接执行 Python 和 shell 代码"
  },
  vision: {
    label: "视觉",
    description: "分析图片和视觉内容"
  },
  image_gen: {
    label: "图像生成",
    description: "使用 DALL-E 等模型生成图片"
  },
  tts: {
    label: "文本转语音",
    description: "把文本转换为语音音频"
  },
  skills: {
    label: "技能",
    description: "创建、管理并执行可复用技能"
  },
  memory: {
    label: "记忆",
    description: "存储并召回持久知识"
  },
  session_search: {
    label: "会话搜索",
    description: "搜索历史会话内容"
  },
  clarify: {
    label: "澄清提问",
    description: "在需要时向用户发起澄清"
  },
  delegation: {
    label: "任务委派",
    description: "为并行任务派生子代理"
  },
  cronjob: {
    label: "计划任务",
    description: "创建和管理定时任务"
  },
  moa: {
    label: "多代理协作",
    description: "协调多个 AI 模型协同工作"
  },
  todo: {
    label: "任务规划",
    description: "为复杂任务创建和管理待办列表"
  },
  file_to_markdown: {
    label: "File to Markdown",
    description: "Convert dropped files (PDF, DOCX, PPTX, image, HTML, ...) to clean Markdown for the agent to ingest."
  },
  mcpServers: "MCP 服务器",
  mcpDescription: "在 config.yaml 中配置的模型上下文协议服务器。在终端中使用 <code>hermes mcp add/remove</code> 管理。",
  http: "HTTP",
  stdio: "标准IO",
  disabled: "已禁用",
  panels: {
    gbrain: {
      title: "GBrain（持久记忆）",
      subtitle: "基于 Postgres 的个人知识大脑，提供 30+ MCP 工具 — 混合搜索、综合分析、知识图谱和梦境循环。通过 PGLite 实现本地优先（零配置，无需 Docker）。让你的代理不再失忆的记忆层。",
      healthy: "健康",
      unhealthy: "异常",
      notInstalled: "GBrain 未安装。使用 <code>bun install -g github:garrytan/gbrain</code> 安装，然后用 <code>gbrain init --pglite --no-embedding</code> 初始化。"
    },
    browserHarness: {
      title: "Browser Harness + Browser Use",
      subtitle: "通过 Chrome DevTools Protocol 实现的 LLM 驱动浏览器自动化。代理可以打开页面、点击、输入、填表、提取数据并进行网站 QA 测试。browser-harness 是 CDP 连接器，browser-use 是代理大脑。与 agent-reach（研究）和 watch-skill（视频验证）配合实现完整的网络能力。",
      installed: "已安装",
      doctorOk: " — 诊断：正常",
      doctorIssues: " — 诊断：发现问题",
      doctorNotRun: " — 诊断：未运行",
      hint: "将 browser-use 添加为 MCP 服务器：在 MCP 屏幕搜索 \"browser-use\"。在设置中配置 BU_CDP_URL 以通过 CDP 连接 Chrome。",
      notInstalled: "Browser Harness 未安装。使用 <code>uv tool install browser-harness</code> 安装（Python 3.12+）。然后在 Chrome 中通过 <code>chrome://inspect/#remote-debugging</code> 启用远程调试。"
    },
    officecli: {
      title: "OfficeCLI（Office 文档自动化）",
      subtitle: "创建、读取、编辑和渲染 Word (.docx)、Excel (.xlsx) 和 PowerPoint (.pptx) 文档 — 无需安装 Office。单一二进制文件，内置 HTML/PNG 渲染引擎、350+ Excel 公式、模板合并和数据透视表。markitdown 读取转换的写入端补充。可在 MCP 屏幕中作为 MCP 服务器添加。",
      installed: "已安装",
      hint: "添加为 MCP 服务器：在 MCP 屏幕搜索 \"officecli\"。代理可以通过 CLI 或 MCP 创建、编辑和渲染 Office 文档。",
      notInstalled: "OfficeCLI 未安装。使用 <code>npm install -g @officecli/officecli</code> 安装或从 <code>https://github.com/iOfficeAI/OfficeCLI</code> 下载。单一二进制文件，无需 .NET 运行时。"
    },
    graphify: {
      title: "Graphify（概念知识图谱）",
      subtitle: "将任何文件夹（代码、文档、论文、图片）转换为可导航的概念知识图谱，带有社区检测。发现你从未想到的跨文档连接。用语义概念图谱补充 CodeGraph（代码 AST 结构）。输出：交互式 HTML、GraphRAG JSON、审计报告。可作为 MCP 服务器供代理查询。",
      installed: "已安装",
      hint: "添加为 MCP 服务器：在 MCP 屏幕搜索 \"graphify\"。运行 <code>graphify &lt;路径&gt;</code> 构建图谱，然后用 <code>graphify query \"&lt;问题&gt;\"</code> 查询。",
      notInstalled: "Graphify 未安装。使用 <code>uv tool install 'graphifyy[mcp]'</code> 安装（Python 3.12+）。"
    },
    foundry: {
      title: "Helix Foundry（数据本体）",
      subtitle: "可选。把你的数据库与文档汇入一个本体，每个值都能追溯到来源行或原文引用，并给出带引用的回答。需主动启用——它不会自动启动，也不会从聊天轮次中访问。",
      running: "运行中，镜像已锁定",
      unpinned: "运行中的镜像不是锁定版本——使用前请核实",
      noDocker: "Docker 不可用",
      stopped: "未运行",
      probing: "正在探测…",
      ontologies: "本体",
      connectors: "个可用连接器",
      dataBlocked: "不可读",
      hint: "启动命令：<code>docker compose -f agent-desktop/resources/foundry/compose.yaml up -d --wait</code>。站点、S3 存储与 REST API 仅发布到环回地址；<code>down -v</code> 会删除已存储的连接器凭据。"
    },
    laya: {
      subtitle: "本地 System-1 决策引擎——带置信度与弃权的类型化 choice/score/noul 决策，通过 MCP 暴露给控制台。",
      ready: "就绪",
      broken: "已安装但版本探测失败"
    },
    governance: {
      title: "工作区治理",
      subtitle: "来自 AI Workspace 的策略注册表、计划任务与共享——即控制台的治理视图。审批结论由你送达到工作区的 resolve 端点。",
      unavailable: "治理界面不可达",
      visible: "可见"
    },
    discovered: {
      title: "已发现的工具",
      subtitle: "单独安装。桌面端负责检测并把可执行文件交给运行时，不负责监管或打包。",
      probing: "正在探测…"
    },
    openviking: {
      reachable: "可达",
      unreachable: "不可达"
    },
    weknora: {
      reachable: "可达",
      unreachable: "不可达"
    },
    xerj: {
      subtitle:
        "搜索／索引引擎接入面。控制台可探测集群健康状态，并一键注册 `xerj mcp` 供 MCP 使用。",
      reachable: "可达",
      unreachable: "XERJ 不可达",
      installMcp: "安装"
    }
  },
  empty: "没有可用的工具",
  emptyHint: "此版本未报告任何工具集。",
  agentReachTitle: "互联网能力（Agent-Reach）",
  agentReachSubtitle: "Agent-Reach 为运行时智能体提供互联网访问：Twitter、Reddit、YouTube、GitHub、RSS、网页搜索等。在网关机器上运行以下命令安装：python -m pip install --user git+https://github.com/Panniantong/Agent-Reach.git",
  agentReachInstalled: "已安装",
  agentReachNotInstalled: "未安装 Agent-Reach。运行时智能体没有互联网能力工具。",
  agentReachScanning: "正在扫描…",
  agentReachRefresh: "刷新",
  workspace: {
    subtitle: "AI Workspace 前端界面。Agentic OS 控制台负责挂载、监管与治理；聊天和文件仍留在工作区内部。",
    start: "启动",
    stop: "停止",
    probing: "正在探测…",
    reachable: "可达",
    unreachable: "AI Workspace 不可达：",
    attachedAt: "挂载于"
  }
};

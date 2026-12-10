<p align="center">
  <img width="360" alt="Cubecloud" src="build/branding/cubecloud-logo.svg" />
</p>

# Cubecloud Foundry — 二进制文件

> **这是桌面二进制文件的安装与功能文档。** agentic-OS monorepo 的 README 位于
> [`../README.md`](../README.md)；关于“这是什么、为什么是这样、下一步看哪里”的总索引位于
> [`../docs/HANDBOOK.md`](../docs/HANDBOOK.md)。

Cubecloud Foundry 是一个原生 Electron 桌面应用，为单个操作者提供统一的控制面板，用于管理**运行时选择**、**提供者选择**、**技能**、**记忆**、**计划任务**和**可选的代码智能**——而不会将工作流绑定到托管包装层或单一供应商 CLI。

**最新版本：[v2.10.87](https://github.com/JZKK720/cubecloud-agentic-os/releases/tag/v2.10.87)** —
运行时整合（移除 IronClaw 与 OpenClaw）、console kernel 和联合 compose
栈、Helix Foundry、Vector → Loki 可观测性，以及容器镜像和 Windows 发布
产物的 CI 修复。

## 用户可见内容

- 首次启动时的**运行时选择器** — Hermes（默认，端口 8642）、
  DeepSeek Harness（可选 stdio 通道）和 Raven（可选，18792 WebSocket-RPC
  接入通道，自带 WebUI 位于 18793）。运行时选择与提供者选择是相互独立的决策。
- **提供者层** — 与本地提供者（Ollama、LM Studio、vLLM、llama.cpp、任何 OpenAI 兼容端点）和远程 API（OpenAI、Anthropic、Google Gemini、Azure OpenAI、OpenRouter，以及操作者自己的网关）通信。
- **模型页面** — 扫描 `127.0.0.1` 上的运行中本地服务器，并以单击方式提供 Ollama / LM Studio 建议，每张卡片带 30 秒探测间隔的健康点。
- **对话界面** — 支持 SSE 流式传输、Markdown 渲染、语法高亮和令牌用量显示。
- **会话管理** — 全文搜索（SQLite FTS5）、按日期分组的历史记录、跨对话恢复与搜索。
- **配置文件切换** — 每个配置文件的提供者、会话和状态相互隔离。
- **可选 sidecar** — CodeGraph（语义代码智能）、EverOS（记忆 + harness）、Headroom（上下文压缩）— 全部由用户主动启用，不会静默安装。
- **技能、记忆、计划任务、看板和方案** 面板 — 由用户控制的、可检视的 JSON 注册表支持。
- **自动更新** — 通过 `electron-updater` 指向本仓库的 GitHub Releases feed。
- **国际化** — 通过 i18next 支持 8 种语言环境。

## 预览

每张图片均为当前桌面构建的全页截图。画廊涵盖首次启动、运行时发现以及侧边栏中暴露的每个主要操作者界面。

<table>
<tr>
<td width="50%" align="center"><b>欢迎 &amp; 首次启动</b><br/><img width="100%" alt="欢迎" src="previews/welcome.png" /></td>
<td width="50%" align="center"><b>远程网关接入</b><br/><img width="100%" alt="远程网关" src="previews/welcome-remote.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>SSH 隧道交接</b><br/><img width="100%" alt="SSH 交接" src="previews/welcome-ssh.png" /></td>
<td width="50%" align="center"><b>运行时检测</b><br/><img width="100%" alt="运行时检测" src="previews/runtime-detection.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>对话（SSE 流式）</b><br/><img width="100%" alt="对话" src="previews/chat.png" /></td>
<td width="50%" align="center"><b>会话（SQLite FTS5）</b><br/><img width="100%" alt="会话" src="previews/sessions.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>配置文件</b><br/><img width="100%" alt="配置文件" src="previews/agents.png" /></td>
<td width="50%" align="center"><b>角色（遗留）</b><br/><img width="100%" alt="角色" src="previews/persona.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>方案</b><br/><img width="100%" alt="方案" src="previews/plans.png" /></td>
<td width="50%" align="center"><b>CodeGraph（可选 sidecar）</b><br/><img width="100%" alt="CodeGraph" src="previews/codegraph.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>EverOS（可选 sidecar）</b><br/><img width="100%" alt="EverOS" src="previews/everos.png" /></td>
<td width="50%" align="center"><b>Headroom（可选 sidecar）</b><br/><img width="100%" alt="Headroom" src="previews/headroom.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>模型（Ollama + LM Studio 扫描）</b><br/><img width="100%" alt="模型" src="previews/models.png" /></td>
<td width="50%" align="center"><b>提供者</b><br/><img width="100%" alt="提供者" src="previews/providers.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>技能</b><br/><img width="100%" alt="技能" src="previews/skills.png" /></td>
<td width="50%" align="center"><b>记忆</b><br/><img width="100%" alt="记忆" src="previews/memory.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>工具</b><br/><img width="100%" alt="工具" src="previews/tools.png" /></td>
<td width="50%" align="center"><b>工作区</b><br/><img width="100%" alt="工作区" src="previews/workspace.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>计划任务</b><br/><img width="100%" alt="计划任务" src="previews/schedules.png" /></td>
<td width="50%" align="center"><b>网关</b><br/><img width="100%" alt="网关" src="previews/gateway.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>MCP</b><br/><img width="100%" alt="MCP" src="previews/mcp.png" /></td>
<td width="50%" align="center"><b>设置</b><br/><img width="100%" alt="设置" src="previews/settings.png" /></td>
</tr>
</table>

## Skills 生态 —— 3 层划分

Skills 表面来自三个相互独立的技能树，各有不同的生命周期。三者之间**不存在重复**——它们面向不同的受众、解决不同的问题。

### 第 1 层 —— 桌面内置（48 个技能，随 asar 打包发布）

这些是 **Skills → Browse** 中的 48 个技能，位于打包后二进制内的
`agent-desktop/.agents/skills/<name>/SKILL.md`，从首次启动起即可离线使用。

当前集合覆盖操作者实际会用到的工作面：

| 类别 | 代表技能 |
|---|---|
| 运行时与工作流 | `sp-plan`、`sp-execute`、`sp-debug`、`sp-verify`、`sp-finish-branch` |
| 自主执行 | `fable-mode`、`sp-parallel`、`sp-subagents`、`full-output-enforcement` |
| 工程实践 | `karpathy-guidelines`、`po-tdd`、`po-diagnose`、`gstack-qa`、`gstack-investigate` |
| 设计与质量 | `design-taste-frontend`、`high-end-visual-design`、`industrial-brutalist-ui` |
| 图像与品牌 | `brandkit`、`image-to-code`、`imagegen-frontend-mobile`、`imagegen-frontend-web` |

目录本身是唯一事实源；Browse 标签页读取打包后的 frontmatter，不维护一份手写清单。

### 第 2 层 —— Hermes 内置（安装运行时后引入）

当 Hermes 运行时被安装（首次启动的本地安装）后，桌面会发现在 hermes-agent 仓库内随发行版一起发布的技能，路径为 `<HERMES_REPO>/skills/<category>/<name>/SKILL.md`。它们会与桌面内置的条目一起出现在 Skills → Browse 标签页，标记为 `source: "bundled"`。数量随 Hermes 版本变化；运行时安装完成后通常会有 100+ 条。

### 第 3 层 —— Monorepo 开发者态（48 个技能，仅源码）

仓库根的 `.agents/skills/` 目录保存了 48 个从 8 上游仓库适配而来的技能。这些**不会随二进制一起发布**——它们存在于源码树中，供在本 monorepo 内运行 Copilot / Claude Code / 其他 agent 的贡献者使用。桌面看不到它们；它们面向贡献者，而非终端用户。

每个技能的完整明细见 monorepo README 的 ["What ships in this repo"](../README.md#what-ships-in-this-repo)。

## 安装

最新的稳定安装包是 **v2.10.87**，发布地址：
<https://github.com/JZKK720/cubecloud-agentic-os/releases/tag/v2.10.87>。
较早的版本列于
[Releases 页面](https://github.com/JZKK720/cubecloud-agentic-os/releases)。
v0.6.0 和 v0.6.1 已被标记为预发布版本，因为它们是从现已退役的 `apps/desktop-shell/` wrapper 树构建的；**请使用 v2.10.87 或更新版本**。

### 环境要求

桌面二进制是自包含的——**安装它不需要任何前置条件。**首次启动时，用户选择一种连接方式：

### Windows

从
[v2.10.87 发布](https://github.com/JZKK720/cubecloud-agentic-os/releases/tag/v2.10.87)
下载 `cubecloud-agent-desktop-2.10.87-setup.exe` 并运行。NSIS 安装程序为每用户一键安装，会在 Windows“程序和功能”中注册 `cubecloud-agent-desktop`。

> **Windows 用户提示：** 安装程序未进行代码签名。Windows SmartScreen 在首次启动时会发出警告——点击**更多信息**→**仍要运行**。代码签名是已知的跟进项；OEM 构建路径（含企业证书）详见
> [`../docs/legal/COMMERCIAL_LICENSE.md`](../docs/legal/COMMERCIAL_LICENSE.md)。

若不需要安装程序，也可以下载 `cubecloud-agent-desktop-2.10.87-portable.exe` — 单文件便携版，无需安装步骤。

### macOS / Linux

自 v2.10.82 起**发布仅面向 Windows**。macOS 与 Linux 构建任务已被移除，而不是让它们持续失败——它们需要 Apple 公证与 Linux 签名凭据，而本仓库并不具备。`npm run build:mac` 与 Linux 目标不再受支持。

### 可选组件（用户自行安装，桌面自动发现）

这些组件不随包发布，桌面会在本机发现已安装的实例，也可在界面中手动指向其地址。

### MCP 服务器（在 MCP 界面按需启用）

MCP 服务器不随包发布，桌面在 **MCP** 界面按需启用。启用后，桌面会把该服务器的工具清单投影进运行时，每轮对话都可见。

## 工作原理

首次启动时，应用会：

1. 询问是在**本地**运行智能体（桌面在 `127.0.0.1:<port>` 上启动运行时）、通过 HTTPS 连接到**远程**网关，还是通过 SSH 隧道进行**SSH 转发**。
2. **本地模式：** 检查所选运行时是否已在运行；若未运行，则执行官方安装程序，进行依赖解析与进度跟踪。
3. **远程 / SSH 模式：** 提示输入网关 URL，并验证所选运行时实际暴露的传输约束——Hermes 使用 HTTPS/SSE，Raven 使用 WebSocket-RPC——随后跳过本地安装。
4. 提示输入**提供者**（本地模型端点或远程 API），并将凭据存储于每配置文件的凭据池中。
5. 设置完成后启动主工作区。

Hermes 对话走默认 HTTP/SSE 网关 `http://127.0.0.1:8642`。DeepSeek
Harness 是子进程 JSON-RPC stdio 运行时，不是 HTTP 网关。Raven 接入
18792 的 WebSocket-RPC 网关；该网关提供 `/health`、`/auth` 与 `/rpc`，
而 Raven 自己位于 18793 的 WebUI 才是交互式对话界面。渲染端只解析所选运行时真实暴露的传输。

## 支持的运行时与提供者

### 运行时提供者（3 个）

| 运行时 | 角色 | 端点 | 集成模式 |
|---|---|---|---|
| **Hermes** | 默认 HTTP/SSE 对话运行时 | 127.0.0.1:8642 | `native-core` |
| **DeepSeek Harness** | 可选子进程 stdio 运行时 | `dsh --profile sdk` JSON-RPC | `optional-stdio` |
| **Raven** | 可选 EverOS 后端接入通道 | WebSocket RPC :18792；WebUI :18793 | `optional-gateway` |

Hermes 是默认对话路径。DeepSeek Harness 与 Raven 是可选通道，且使用不同传输；它们不是 Hermes 的 OpenAI 兼容别名。

### 提供者类型（环回与远程）

- **本地 / 环回：** Ollama、LM Studio、vLLM、llama.cpp，以及用户在 `127.0.0.1` 上运行的任何其他 OpenAI 兼容端点。模型页面（V2.10.60）会扫描这些端点并以单击方式给出建议。
- **远程（HTTPS）：** OpenAI、Anthropic、Google Gemini、Azure OpenAI、OpenRouter，以及操作者配置的任何其他 OpenAI 兼容 API。

本地服务器发现默认仅限环回；LAN 主机需通过渲染端 `scanLocalServers` 调用的 `extraHosts` 参数显式启用。

## Runtime 支持界面：Xerj 与 Helix Foundry

**Xerj 和 Helix Foundry 仍是支持界面，不是对话运行时。**
它们出现在运行时中心，供操作者直接访问；对话运行时目录仍仅包含 Hermes、DeepSeek Harness 和 Raven。

### Xerj

1. 打开 **运行时 → Xerj**。
2. 设置**基础 URL**（默认 `http://127.0.0.1:9200`），并按需填写
   **授权标头**。
3. 选择**保存连接**。授权标头留空会保留已保存的值；选择**清除已保存的授权信息**会将其删除。
4. 选择**测试连接**，探测已配置的服务，并查看版本、集群状态、索引数量和授权说明。
5. 选择**安装 / 重新注册 MCP**，使用已保存的连接设置安装或刷新本地
   `xerj mcp` 条目，再通过**打开 MCP 界面**检查结果。

Xerj 二进制与服务位于 Cubecloud Foundry 之外。桌面不会下载、安装或启动它们；桌面只保存连接配置、探测正在运行的服务并注册 MCP 命令。使用此界面前，请先将
`xerj` 安装到 `PATH`，并单独启动 Xerj 服务。

### Helix Foundry

对于由桌面管理的独立部署：

1. 确保 Docker 可用，然后打开 **运行时 → Helix Foundry**。
2. 选择**启动**，在空闲的环回端口上启动随包附带的
   `cubecloud-foundry` Compose 项目。
3. 发现站点端点后，使用**打开界面**。
4. 完成后选择**停止**。桌面的停止操作会保留容器、卷和已保存的连接器
   凭据。

工作区、本体和连接器清单均为只读。

#### 操作者管理的栈模式

仓库提供的 npm 栈命令是具有权威性的操作者接口。进行受支持的完整栈发布时，
先记录状态、停止当前模式、启动 Full 模式，再核验结果：

```powershell
npm.cmd run stack:status
npm.cmd run stack:down
npm.cmd run stack:full
npm.cmd run stack:status
```

Core 与 Full 互斥。`stack:core` 启动不含 Foundry 的 `cc` 控制台、
Vector 和 Loki；`stack:full` 则在 `cubecloud-stack` 中同时启动控制台、
Helix Foundry、Vector 和 Loki。因此，Foundry 在命令层面是可选的：
选择 core 可省略它，选择 full 可启用同置完整栈。操作者切换模式时会
先停止另一个活动模式，并拒绝两个模式同时运行导致的歧义。

Full 模式会复用规范的 Foundry 状态，而不是启动一份平行副本：
`cubecloud-foundry_secrets`、`cubecloud-foundry_work`、
`cubecloud-foundry_storage`、`cubecloud-foundry_mysql` 和
`cubecloud-foundry_helix`。`stack:down` 会移除受支持的项目，但不会删除卷。
执行它之后绝不能再运行 `down -v`，以保留 Foundry 状态和连接器状态。

两种模式都读取根目录的 `.env`；其中的共享镜像与运行时变量记录在
`.env.console.example` 中。Full 模式还会把可选的 `FOUNDRY_AI_*`
提供者设置透传给 Foundry；仓库中跟踪的示例不包含任何秘密值。
操作者必须让控制台指向 gateway 使用的同一个 Hermes 配置目录：

```dotenv
CONSOLE_HERMES_HOME=D:/users/joeyzh/github-pr/hermes-agent/data
```

只有在有意隔离控制台时，才可以使用独立的 `cc_console-data` 卷。
原始 `docker compose` 命令仅用于排障，绝不能作为第二套受支持的操作者接口。

`cubecloud-stack` 运行时，**运行时 → Helix Foundry** 会将部署报告为
**已接入 / 仅连接**。桌面侧的连接只会刷新和读取清单；**打开界面**
会打开外部 Foundry 站点，不属于这一只读连接。该模式不会显示“启动”或
“停止”，桌面也不会启动、停止、切换或迁移该联合项目，更不会操作与之
独立的 `cc` 部署。

## 可选 sidecar（由用户主动启用，不内置）

- **CodeGraph**（`pip install codegraph` + `codegraph init`）— 语义代码智能路径。详见
  [`../docs/CODEGRAPH-RUNTIME.md`](../docs/CODEGRAPH-RUNTIME.md)。
- **EverOS**（`pip install everos`）— 记忆 + harness sidecar。详见
  [`../docs/EVEROS-SIDECAR.md`](../docs/EVEROS-SIDECAR.md)。
- **Headroom**（`pip install headroom-ai`）— 上下文压缩代理。详见
  [`../docs/agent-skills-bundle/HEADROOM.md`](../docs/agent-skills-bundle/HEADROOM.md)
  及仓库内置的工作流技能
  [`../.github/skills/headroom-workflow/`](../.github/skills/headroom-workflow/)。

以上均为可选。桌面在没有任何 sidecar 的情况下完全可用；集成按用户粒度启用。

## 开发

### 环境要求

- Node.js 22（与 `.github/workflows/ci.yml` 中固定的版本一致）
- npm 10+（随 Node 22 附带）
- Windows 10/11 — NSIS / 便携版构建目标
- 类 Unix shell — 开发模式（macOS、Linux、WSL 上均可）

### 安装依赖

```bash
cd agent-desktop
npm install
```

安装会填充 `agent-desktop/node_modules/`，包含桌面运行所需的 930 个运行时包。这是**独立安装** — monorepo 根不管理桌面的 `node_modules/`。

### 开发模式启动

```bash
cd agent-desktop
npm run dev
```

`electron-vite dev` 启动带热更新的 Vite 渲染端、带自动重启的 Electron 主进程，以及 preload 桥。

### 运行聚焦测试套件

```bash
cd agent-desktop
npm run test
```

完整套件约 95 个 Vitest 文件。CI 运行发布把关的 3 个聚焦测试（`App.gateway.dom.test.tsx`、`App.kanban.dom.test.tsx`、`runtimeSessions.test.ts`）。

### 构建 Windows 安装包

```bash
cd agent-desktop
npm run build:win
```

`electron-builder` 会在 `agent-desktop/dist/` 下生成 NSIS 安装包和便携版可执行文件。需要 Windows。

### 校验打包后的 asar

```bash
cd agent-desktop
npm run verify:bundle
```

运行 `release-bundle.test.ts` 套件，断言 asar 包含预期的 `node_modules/`、`out/main/index.js` 与 `out/preload/index.js` 条目，且存在 `BrowserWindow` / `createWindow` / `whenReady` 引用。



## 下一步看哪里

- **agentic-OS monorepo README** — [`../README.md`](../README.md)
- **总手册** — [`../docs/HANDBOOK.md`](../docs/HANDBOOK.md)（一屏总览）
- **长篇分主题深入文档** — [`../docs/handbook/`](../docs/handbook/)（架构、开发、运维）
- **许可证 / 品牌** — [`../LICENSE`](../LICENSE) 与 [`../BRANDING_AND_LICENSE.md`](../BRANDING_AND_LICENSE.md)
- **活跃 / 暂存 / 镜像索引** — [`../docs/RETIRED_AND_LEGACY.md`](../docs/RETIRED_AND_LEGACY.md)
- **技能生态** — [`../.agents/skills/README.md`](../.agents/skills/README.md)（35 个技能，镜像至 `~/.agents/skills/`）
- **运行时编排深入文档** — [`../docs/handbook/ARCHITECTURE.md`](../docs/handbook/ARCHITECTURE.md#runtime-orchestration-deep)
- **Hermes 接入 smoke** — [`../docs/hermes-agent-attach.smoke.md`](../docs/hermes-agent-attach.smoke.md)；可选运行时由当前运行时目录及编排测试覆盖。

## 许可证

Cubecloud 原创工作以 **AGPL-3.0-or-later、Apache-2.0 或 MIT** 三选一方式授权。承载 Cubecloud 原创模块的继承自 `hermes-desktop` 的框架代码保持强 MIT 许可。逐路径拆分与逐版本过渡历史见 [`../LICENSE`](../LICENSE) 与 [`../BRANDING_AND_LICENSE.md`](../BRANDING_AND_LICENSE.md)。

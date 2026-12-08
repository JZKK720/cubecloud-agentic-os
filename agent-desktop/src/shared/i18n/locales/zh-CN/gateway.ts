export default {
  title: "网关",
    toggleUnsupported: "该平台在 Hermes 中配置,桌面端无法切换。",
  messagingGateway: "消息网关",
  platforms: "平台",
  status: "状态",
  running: "运行中",
  stopped: "已停止",
  confirmStopTitle: "停止网关？",
  confirmStopBody:
    "所有已启用的 IM 平台都会断开连接，在你重新启动之前，代理将不再接收消息。",
  confirmStopConfirm: "停止网关",
  gatewayHint: "将 Hermes 连接到 Telegram、Discord、Slack 等平台",
  kicker: "设置后的控制平面",
  heroSummary:
    "在 Hermes 中本地保存网关凭据，仅启用所需的平台桥接，并从一个桌面控制平面管理初始引导期间所呈现的同一组运行时通道。",
  platformsHint:
    "初始引导会设置首个运行时和模型。此界面在之后保持网关服务与平台交接的一致性。",
  supportedBridgesHint:
    "受支持的桥接在您主动启用前保持禁用。仅启用此机器应暴露的提供者与消息通道。",
  platformsEnabled: "{{enabled}}/{{total}} 个平台已启用",
  imChannels: {
    title: "IM 渠道",
    summary:
      "飞书、钉钉、企业微信是规划中的网关通道，目前尚未接入本桌面。请在 Hermes 中配置；此面板仅为只读预览。",
    previewBadge: "预览",
    managedByHermes: "由 Hermes 管理",
    feishu: "飞书 / Lark",
    dingtalk: "钉钉",
    wecom: "企业微信",
  },
  group: {
    messaging: "即时通讯",
    eastern: "东方平台",
    async: "异步渠道",
    home: "智能家居",
  },
  runtimes: {
    title: "运行时",
    summary:
      "与初始欢迎界面所提供的一致的运行时注册表。每一行展示运行时是否在此机器上可用。",
    registryLabel: "运行时注册表",
    refreshAria: "重新扫描运行时注册表",
    empty: "暂未安装任何运行时。欢迎流程将默认安装 Hermes。",
    statusReady: "运行时已就绪，可以挂载网关。",
    statusUnavailable: "运行时在此机器上尚不可用。",
    detected: "已检测",
    responded: "已响应",
    scanning: "扫描中…",
    localProbesLabel: "本机网关探测",
    localProbesRefreshAria: "探测本机网关端口",
    localProbesEmpty: "没有任何本机网关响应。返回欢迎界面安装或挂接。",
    discoveryHint: "该运行时提供可以在欢迎界面调用的发现能力。",
  },
  container: {
    title: "容器发现",
    summary:
      "扫描 Docker Desktop 中的可配对运行时（所有公布 Docker 网关的提供方）。",
    sharedHint: "与欢迎界面共用同一注册表。启动或停止容器后请在此重新扫描。",
    statusLabel: "Docker 扫描状态",
    refreshAria: "重新扫描 Docker Desktop 运行时",
    rescan: "重新扫描",
    empty: "未检测到 Docker 运行时。安装 Docker Desktop 或启动已配对的容器。",
    scannedAt: "上次扫描 {{value}}",
  },
} as const;

// zh-CN — foundry
export default {
  eyebrow: "数据平台",
  title: "Helix Foundry",
  summary: "数据平台的本体与连接器状态，从实时 API 读取。站点令牌保留在主进程中，因此此界面从不接触凭据。",
  refresh: "刷新",
  workspaces: "工作区",
  owner: "已登录为",
  ontologies: "本体",
  connectors: "可用的连接器类型",
  unavailable: "Foundry 不可达",
  unavailableHint: "使用 docker compose -f compose.stack.yaml up -d 启动合并后的栈。控制台从挂载的 secrets 卷读取站点令牌，因此此处无需配置。",
  noWorkspaces: "尚无工作区。在 Foundry 中创建一个，然后刷新。",
  noOntologies: "尚无本体。连接器同步并完成一次生成后，这里会出现一个。",
  noKinds: "API 未报告任何连接器类型。"
};

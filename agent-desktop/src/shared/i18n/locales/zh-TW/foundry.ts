// zh-TW — foundry
export default {
  eyebrow: "資料平台",
  title: "Helix Foundry",
  summary: "資料平台的本體與連接器狀態，從即時 API 讀取。站點權杖保留在主程序中，因此此介面從不接觸憑證。",
  refresh: "重新整理",
  workspaces: "工作區",
  owner: "已登入為",
  ontologies: "本體",
  connectors: "可用的連接器類型",
  unavailable: "Foundry 無法連線",
  unavailableHint: "使用 docker compose -f compose.stack.yaml up -d 啟動合併後的堆疊。主控台從掛載的 secrets 卷讀取站點權杖，因此此處無需設定。",
  noWorkspaces: "尚無工作區。在 Foundry 中建立一個，然後重新整理。",
  noOntologies: "尚無本體。連接器同步並完成一次產生後，這裡會出現一個。",
  noKinds: "API 未回報任何連接器類型。"
};

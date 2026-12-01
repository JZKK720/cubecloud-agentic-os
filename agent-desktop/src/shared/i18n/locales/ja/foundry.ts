// ja — foundry
export default {
  eyebrow: "データ基盤",
  title: "Helix Foundry",
  summary: "データ基盤のオントロジーとコネクタの状態をライブ API から読み取ります。サイトトークンはメインプロセスに留まるため、この画面が認証情報を扱うことはありません。",
  refresh: "更新",
  workspaces: "ワークスペース",
  owner: "サインイン中",
  ontologies: "オントロジー",
  connectors: "利用可能なコネクタ種別",
  unavailable: "Foundry に到達できません",
  unavailableHint: "docker compose -f compose.stack.yaml up -d で統合スタックを起動してください。コンソールはマウントされた secrets ボリュームからサイトトークンを読むため、ここでの設定は不要です。",
  noWorkspaces: "ワークスペースがまだありません。Foundry で作成してから更新してください。",
  noOntologies: "オントロジーがまだありません。コネクタが同期して生成が一度実行されるとここに表示されます。",
  noKinds: "API はコネクタ種別を返しませんでした。"
};

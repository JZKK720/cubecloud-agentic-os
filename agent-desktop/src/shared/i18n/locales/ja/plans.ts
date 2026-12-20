export default {
  "title": "プラン",
  "subtitle": "markdownでRFCの下書きをします。見出しがディスパッチ時にKanbanタスクになります。",
  "savedPlans": "保存済みプラン",
  "empty": "まだプランがありません。右側で作成してください。",
  "composer": "コンポーザー",
  "titlePlaceholder": "プラン名",
  "parse": "パース",
  "save": "プランを保存",
  "parsedSteps": "パース済みステップ",
  "confirmDelete": "このプランを削除しますか?",
  "dispatched": "ディスパッチ済み",
  "dispatchedAt": "最終ディスパッチ {{when}}",
  "dispatch": "Kanbanへディスパッチ",
  "dispatchResult": "ディスパッチ結果",
  "dispatchResultSummary": "{{count}}件のステップをKanbanボードに送信しました。",
  "noTaskId": "(タスクIDが返されませんでした)",
  "emptyDetail": "左のプランを選ぶか、新規作成してください。",
  "owner": "担当: {{name}}",
  "dependsOn": "依存: {{ids}}",
  "stepSingular": "ステップ",
  "stepPlural": "ステップ",
  "remoteUnsupported": "プランはローカル専用です。このサーフェスを使うにはローカルまたはSSHトンネルに切り替えてください。",


  // Autoplan briefs (V2 Step 15 — gstack /autoplan)
  "briefsTitle": "判断ブリーフ",
  "briefsHint": "plan-tuneスキルを持つステップがインライン質問のためにスキャンされました。ディスパッチ前にプランを絞り込むために回答してください。",
  "noBriefs": "このプランには判断ブリーフがありません。",
  "buildBriefs": "ブリーフをスキャン",
  "applyAnswers": "回答を適用",
  "answersApplied": "回答がプランに反映されました。",
  "briefRequired": "必須",

  // Careful precheck (V2 Step 9 — gstack /careful)
  carefulWarning: "プランに破壊的コマンドが含まれています",
  carefulVerdict: "判定: {{verdict}}",
  carefulReason: "{{reason}}",
  carefulReview: "コマンドを確認",
  carefulDismiss: "閉じる",  samplePlan: `# ようこそプラン

これはアイデアを実行可能なステップに整理するためのスタータープランです。
下の markdown を編集し、**解析** をクリックするとステップ一覧が更新されます。

## 概要
オーケストレーター画面の簡単なツアーです。ここでは普通の markdown を使います。
各見出しが 1 つのステップになります。\`Owner:\` と \`Depends on:\` の行で
担当者と依存順序を指定します。\`#mvp\` のようなタグはボード上のフィルタとして
表示されます。

## ようこそ画面を作る
Owner: joey
ようこそダイアログをオンボーディングに組み込む小さなステップです。
初回実行時に design-taste-frontend スキルから 3 つのダイヤルを初期化します #mvp。

## ダイヤルのスライダーを接続する
Depends on: ようこそ画面を作る
変化度 / 構造度 / 密度をプロファイル配下の JSON に保存し、システムプロンプトに
注入します。

## ようこそモーダルをレイアウトに組み込む
このモーダルは、プロファイルごとに非表示を記憶できる画面の 1 つにします。
`,

  kanban: {
    title: "カンバンボード",
    placeholder: "新しいタスクのタイトル",
    add: "タスクを追加",
    empty: "この列にはまだタスクがありません。",
    complete: "完了",
    block: "ブロック",
  },
} as const;

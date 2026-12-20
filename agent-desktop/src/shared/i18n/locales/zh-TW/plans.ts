export default {
  "title": "計畫",
  "subtitle": "用 markdown 起草 RFC。每個標題會在調度時變成 Kanban 工作。",
  "savedPlans": "已儲存的計畫",
  "empty": "還沒有計畫。請在右側撰寫。",
  "composer": "編輯器",
  "titlePlaceholder": "計畫標題",
  "parse": "解析",
  "save": "儲存計畫",
  "parsedSteps": "已解析的步驟",
  "confirmDelete": "刪除此計畫?",
  "dispatched": "已調度",
  "dispatchedAt": "最近調度 {{when}}",
  "dispatch": "調度到 Kanban",
  "dispatchResult": "調度結果",
  "dispatchResultSummary": "{{count}} 個步驟已送到 Kanban 看板。",
  "noTaskId": "(沒有回傳 task id)",
  "emptyDetail": "請在左側選取計畫,或撰寫新計畫。",
  "owner": "負責人: {{name}}",
  "dependsOn": "相依於 {{ids}}",
  "stepSingular": "步",
  "stepPlural": "步",
  "remoteUnsupported": "計畫僅在本機模式下可用。請切換到本機或 SSH-tunnel 模式。",


  // Autoplan briefs (V2 Step 15 — gstack /autoplan)
  "briefsTitle": "決策簡報",
  "briefsHint": "已掃描附帶 plan-tune 技能的步驟,尋找內嵌問題。請填寫以在分派前完善計畫。",
  "noBriefs": "此計畫沒有決策簡報。",
  "buildBriefs": "掃描簡報",
  "applyAnswers": "套用答案",
  "answersApplied": "答案已併入計畫。",
  "briefRequired": "必填",

  // Careful precheck (V2 Step 9 — gstack /careful)
  carefulWarning: "計畫包含破壞性指令",
  carefulVerdict: "判定: {{verdict}}",
  carefulReason: "{{reason}}",
  carefulReview: "檢視指令",
  carefulDismiss: "略過",  samplePlan: `# 歡迎計畫

這是一份起始計畫，協助你把想法整理成可執行步驟。編輯下面的
markdown，然後點擊 **解析** 重新整理步驟清單。

## 概覽
快速了解編排介面的用法。這裡用的是普通 markdown：每個標題都會變成一個
步驟。用 \`Owner:\` 與 \`Depends on:\` 行標註負責人與相依順序。像 \`#mvp\`
這樣的標籤會顯示為看板上的篩選條件。

## 建立歡迎畫面
Owner: joey
這是一個小步驟，把歡迎對話框接入引導流程。首次執行會用
design-taste-frontend 技能初始化那三個調節旋鈕 #mvp。

## 接通調節滑桿
Depends on: 建立歡迎畫面
把變化度 / 結構度 / 密度持久化到該設定檔下的 JSON 檔案，並注入到系統提示中。

## 把歡迎彈窗併入整體版面
這個彈窗應當成為使用者可依設定忽略並記住的介面之一。
`,

  kanban: {
    title: "看板",
    placeholder: "新任務標題",
    add: "新增任務",
    empty: "此欄尚無任務。",
    complete: "完成",
    block: "封鎖",
  },
} as const;

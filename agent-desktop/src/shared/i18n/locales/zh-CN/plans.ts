export default {
  "title": "计划",
  "subtitle": "用 markdown 起草 RFC。每个标题都会在调度时变成一个 Kanban 任务。",
  "savedPlans": "已保存的计划",
  "empty": "还没有计划。在右侧编写。",
  "composer": "编辑器",
  "titlePlaceholder": "计划标题",
  "parse": "解析",
  "save": "保存计划",
  "parsedSteps": "已解析的步骤",
  "confirmDelete": "删除此计划?",
  "dispatched": "已调度",
  "dispatchedAt": "最近调度 {{when}}",
  "dispatch": "调度到 Kanban",
  "dispatchResult": "调度结果",
  "dispatchResultSummary": "{{count}} 个步骤已发到 Kanban 看板。",
  "noTaskId": "(没有返回任务 ID)",
  "emptyDetail": "在左侧选择计划,或编写新计划。",
  "owner": "负责人: {{name}}",
  "dependsOn": "依赖 {{ids}}",
  "stepSingular": "步",
  "stepPlural": "步",
  "remoteUnsupported": "计划仅在本地模式下可用。请切换到本地或 SSH-tunnel 模式。",


  // Autoplan briefs (V2 Step 15 — gstack /autoplan)
  "briefsTitle": "决策简报",
  "briefsHint": "已扫描带有 plan-tune 技能的步骤,寻找内联问题。请填写以在分派前完善计划。",
  "noBriefs": "此计划没有决策简报。",
  "buildBriefs": "扫描简报",
  "applyAnswers": "应用答案",
  "answersApplied": "答案已合并到计划中。",
  "briefRequired": "必填",

  // Careful precheck (V2 Step 9 — gstack /careful)
  carefulWarning: "计划包含破坏性命令",
  carefulVerdict: "判定: {{verdict}}",
  carefulReason: "{{reason}}",
  carefulReview: "查看命令",
  carefulDismiss: "忽略",  samplePlan: `# 欢迎计划

这是一份起始计划，帮助你把手头的想法整理成可执行步骤。编辑下面的
markdown，然后点击 **解析** 刷新步骤列表。

## 概览
快速了解编排界面的用法。这里用的是普通 markdown：每个标题都会变成一个
步骤。用 \`Owner:\` 与 \`Depends on:\` 行来标注负责人和依赖顺序。像 \`#mvp\`
这样的标签会显示为看板上的筛选条件。

## 搭建欢迎界面
Owner: joey
这是一个小步骤，把欢迎对话框接入引导流程。首次运行会用
design-taste-frontend 技能初始化那三个调节旋钮 #mvp。

## 接通调节滑块
Depends on: 搭建欢迎界面
把变化度 / 结构度 / 密度持久化到该配置下的 JSON 文件，并注入到系统提示中。

## 把欢迎弹窗并入整体布局
这个弹窗应当成为用户可按配置忽略并记住的界面之一。
`,

  kanban: {
    title: "看板",
    placeholder: "新任务标题",
    add: "添加任务",
    empty: "此列暂无任务。",
    complete: "完成",
    block: "阻塞",
  },
} as const;

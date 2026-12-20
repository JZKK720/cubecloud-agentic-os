export default {
  "title": "Plans",
  "subtitle": "Sketch an RFC in markdown. Each heading becomes a Kanban task on dispatch.",
  "savedPlans": "Saved plans",
  "empty": "No plans yet. Compose one on the right.",
  "composer": "Composer",
  "titlePlaceholder": "Plan title",
  "parse": "Parse",
  "save": "Save plan",
  "parsedSteps": "Parsed steps",
  "confirmDelete": "Delete this plan?",
  "dispatched": "Dispatched",
  "dispatchedAt": "Last dispatched {{when}}",
  "dispatch": "Dispatch to Kanban",
  "dispatchResult": "Dispatch result",
  "dispatchResultSummary": "{{count}} step(s) sent to the Kanban board.",
  "noTaskId": "(no task id returned)",
  "emptyDetail": "Select a plan on the left, or compose a new one.",
  "owner": "owner: {{name}}",
  "dependsOn": "depends on {{ids}}",
  "stepSingular": "step",
  "stepPlural": "steps",
  remoteUnsupported: "Plans are local-only. Switch to a local or SSH-tunnel mode to use this surface.",

  // Autoplan briefs (V2 Step 15 — gstack /autoplan)
  briefsTitle: "Decision briefs",
  briefsHint:
    "Steps that carry the plan-tune skill were scanned for inline questions. Fill them in to refine the plan before dispatching.",
  noBriefs: "No decision briefs for this plan.",
  buildBriefs: "Scan for briefs",
  applyAnswers: "Apply answers",
  answersApplied: "Answers stitched into plan.",
  briefRequired: "Required",

  // Careful precheck (V2 Step 9 — gstack /careful)
  carefulWarning: "Plan contains a destructive command",
  carefulVerdict: "Verdict: {{verdict}}",
  carefulReason: "{{reason}}",
  carefulReview: "Review command",
  carefulDismiss: "Dismiss",
  samplePlan: `# Welcome plan

This is a starter plan to help you shape ideas into actionable steps. Edit
the markdown below and click **Parse** to refresh the step list.

## Overview
A quick tour of the orchestrator surface. We use plain markdown: every
heading becomes a step. Use the \`Owner:\` and \`Depends on:\` lines to attach
ownership and ordering. Tags like \`#mvp\` are surfaced as filters on the board.

## Set up the welcome screen
Owner: joey
This is a small step that wires the welcome dialog into the onboarding flow.
The first run seeds the dials from the design-taste-frontend skill #mvp.

## Wire the dial sliders
Depends on: Set up the welcome screen
Persist variance / motion / density to a JSON file under the profile and
inject them into the system prompt.

## Roll the welcome modal into the layout
The modal should be one of the surfaces the user can dismiss-and-remember
per profile.
`,

  kanban: {
    title: "Kanban board",
    placeholder: "New task title",
    add: "Add task",
    empty: "No tasks in this column yet.",
    complete: "Complete",
    block: "Block",
  },
} as const;

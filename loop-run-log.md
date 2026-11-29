# Loop Run Log — cubecloud-agentic-os

Append one entry per run. Prune entries older than 30 days.

## Format

```json
{
  "run_id": "2026-11-26T08:15:00Z",
  "pattern": "pr-babysitter",
  "duration_s": 45,
  "items_found": 4,
  "actions_taken": 0,
  "escalations": 0,
  "tokens_estimate": 52000,
  "outcome": "report-only | fix-proposed | escalated | no-op"
}
```

## Recent Runs

{
  "run_id": "2026-11-28T12:55:00Z",
  "pattern": "pr-babysitter",
  "duration_s": 120,
  "items_found": 1,
  "actions_taken": 0,
  "escalations": 1,
  "tokens_estimate": 30000,
  "outcome": "report-only"
}

{
  "run_id": "2026-11-25T17:05:00Z",
  "pattern": "pr-babysitter",
  "duration_s": 240,
  "items_found": 2,
  "actions_taken": 0,
  "escalations": 2,
  "tokens_estimate": 40000,
  "outcome": "report-only"
}

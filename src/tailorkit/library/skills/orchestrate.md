---
id: skill/orchestrate
kind: skill
version: 1.0.0
when: always
description: "Coordinate a multi-agent task from the main session using the orchestrator's plan file. Use for large tasks that span several agents."
whenToUse: "running a plan written by the orchestrator agent"
slots: [roster]
---
# Orchestrate

Run in the main session. Subagents cannot be assumed to call other subagents.

1. Have the `orchestrator` agent write `docs/ai/plans/<task>.md`.
2. Delegate each step to its owner with a brief of at most ~100 words: goal, file scope, done criteria, plan path.
3. Collect reports (core/report-format). Forward only `ASK` items to the user.
4. Never let two agents write the same scope.

## Roster
{{roster}}

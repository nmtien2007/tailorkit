---
id: hermes/orchestrate
kind: skill
version: 1.0.0
description: "Plan and run a multi-step task by delegating to the project's roles with delegate_task. Use for large tasks that span several roles."
slots: [roster]
---
# Orchestrate

Run this in the main agent. Delegation is one level deep: a child cannot delegate.

1. Write the plan to `docs/ai/plans/<task>.md`: ordered steps, one owner each, file scope per step, done criteria.
2. Delegate each step with `delegate_task`, brief of max ~100 words:
   - `goal`: the outcome and done criteria.
   - `context`: "Read `.agents/skills/<role>/SKILL.md` and follow it", file scope, plan path, applicable decisions.
3. Independent steps may go together as `tasks=[{goal, context}, ...]`. Only batch steps whose write scopes do not overlap. Hermes rejects a batch above its concurrency limit (default 10).
4. Collect reports (core/report-format). Children cannot ask the user: forward only `ASK` items, record the answer in the wiki, then delegate again with it.

## Roster
`agent:x` is a role to delegate to; `skill:x` and `command:x` are skills in `.agents/skills/x/`.
<!-- roster:start (auto-generated, do not edit by hand) -->
{{roster}}
<!-- roster:end -->

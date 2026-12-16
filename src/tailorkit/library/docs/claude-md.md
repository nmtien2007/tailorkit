---
id: doc/claude-md
kind: doc
version: 1.0.0
requires: [core/safety-rules]
slots: [project_name, languages, frameworks, build_command, test_command, lint_command, run_command, conventions, forbidden_paths, modules_list]
---
# {{project_name}}

Languages: {{languages}} | Frameworks: {{frameworks}}

## Commands
- Build: `{{build_command}}`
- Test: `{{test_command}}`
- Lint: `{{lint_command}}`
- Run: `{{run_command}}`

## Conventions
{{conventions}}

## Do not touch
{{forbidden_paths}}

## Modules
{{modules_list}}

## Context
- Architecture: @docs/ai/architecture.md
- Decisions and open questions: @docs/ai/wiki/index.md (details by ID in `decisions.md` / `open-questions.md`)
[% if map %]- Codebase map: read `docs/ai/codebase-map.md` before Grep.
[% endif %]
Agents report per core/report-format and ask the user when unsure (core/escalation); see `.claude/agents/`.

[[ safety ]]

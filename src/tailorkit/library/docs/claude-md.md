---
id: doc/claude-md
kind: doc
version: 1.2.0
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
[% if map %]- Codebase map: read `code_graph/codebase-map.md` before Grep.
[% endif %]
[% if map %]## Keeping the codebase map current
The map is a snapshot. After you add, delete, move or rename files, change imports, or rename functions or classes or change their parameters, run `[[ refresh_cmd ]]` (fast, offline, rewrites only the map). If it fails on a missing dependency, run `[[ install_cmd ]]` once. To see what imports a file and what it imports, run `[[ refresh_cmd ]] --related <file>` (writes nothing). Before planning a new feature, run `[[ refresh_cmd ]] --suggest "<words>" --like <similar existing thing>` (words and synonyms in the languages of the code and commit messages; `--like` is optional). It finds only part of the files: keep researching. Never edit the map by hand.

[% endif %]Agents report per core/report-format and ask the user when unsure (core/escalation); see `.claude/agents/`.

[[ safety ]]

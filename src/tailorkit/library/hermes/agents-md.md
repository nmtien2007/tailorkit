---
id: hermes/agents-md
kind: doc
version: 1.2.0
requires: [core/safety-rules]
slots: [project_name, languages, frameworks, build_command, test_command, lint_command, run_command, conventions, forbidden_paths, modules_list, role_list, rule_list]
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

## Context (read when relevant)
- Architecture: `docs/ai/architecture.md`
- Decisions and open questions: `docs/ai/wiki/index.md` (details by ID in `decisions.md` / `open-questions.md`)
[% if map %]- Codebase map: read `code_graph/codebase-map.md` before searching. It is a snapshot: after you add, delete, move or rename files, change imports, or rename functions or classes or change their parameters, run `[[ refresh_cmd ]]` (offline, rewrites only the map); if a dependency is missing, run `[[ install_cmd ]]` once. To see what imports a file and what it imports, run `[[ refresh_cmd ]] --related <file>` (writes nothing). Before planning a new feature, run `[[ refresh_cmd ]] --suggest "<words>" --like <similar existing thing>` (words and synonyms in the languages of the code and commit messages; `--like` is optional). It finds only part of the files: keep researching.
[% endif %]
## Architecture rules (read before changing code)
{{rule_list}}

## Roles
There are no agent files here: each role is a skill. "The `x` agent" means the role in `.agents/skills/x/SKILL.md`.
{{role_list}}

To delegate to a role, call `delegate_task`:
- `goal`: what to achieve and the done criteria.
- `context`: "Read `.agents/skills/<role>/SKILL.md` and follow it", the file scope, and any decision (D-xxx) that applies. The child starts with no history, so include what it needs, max ~100 words.

A child cannot ask the user or delegate further. When it returns `ASK`, ask the user yourself, record the answer in the wiki, then delegate again with that decision.

[[ safety ]]

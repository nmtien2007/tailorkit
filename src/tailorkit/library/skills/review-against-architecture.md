---
id: skill/review-against-architecture
kind: skill
version: 1.0.0
when: arch.style != 'none' or arch.ddd != 'none'
description: "Review code against this project's declared architecture and layer rules. Use when reviewing changes or adding modules."
whenToUse: "reviewing a diff, new module or dependency for architecture conformance"
slots: [architecture_summary]
---
# Review against architecture

{{architecture_summary}}

1. List changed files (`git diff --name-only` or the files given).
2. For each, find its layer/module and check imports against the rules in `.claude/rules/`.
3. Report violations as `path:line | severity | rule -> fix` (core/report-format). Do not edit.

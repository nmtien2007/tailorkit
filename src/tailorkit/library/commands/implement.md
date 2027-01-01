---
id: command/implement
kind: command
version: 1.0.1
when: always
description: "Implement a feature or fix end to end: plan, code, test, review. Invoke with /implement <feature or plan>."
whenToUse: "on demand: build a feature or fix"
manualOnly: true
slots: [build_command, test_command, lint_command, forbidden_paths]
---
# /implement
Implement: $ARGUMENTS

Run these steps in order in the main session. You write the code; agents check it.

1. Plan: goal, files to touch, test plan. Reuse an approved plan if one exists; otherwise show it and wait for the user's OK.
2. If the plan adds modules or crosses layer boundaries, check it with the `architect` agent if available.
3. Code in small steps, following project conventions. Stay within the plan; ask before widening scope.
4. Add or update tests with the `tester` agent if available, otherwise inline.
5. Verify. Build: `{{build_command}}` | Tests: `{{test_command}}` | Lint: `{{lint_command}}`. Fix failures; stop and report after 3 failed attempts. Never weaken a test to make it pass.
6. Review the diff with the `reviewer` agent if available, otherwise inline. Fix `high` findings, then repeat step 5.
7. Report the conclusion first, then findings as `path:line | high|med|low | issue -> fix`. Record any decision the user made with the `wiki` agent if available.

## Do not touch
{{forbidden_paths}}

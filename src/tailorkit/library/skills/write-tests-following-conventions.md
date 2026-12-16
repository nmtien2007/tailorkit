---
id: skill/write-tests-following-conventions
kind: skill
version: 1.0.0
when: facts.tests.present
description: "Write tests that follow this project's test framework and conventions. Use when adding or fixing tests."
whenToUse: "adding tests for new or changed code"
slots: [test_command, conventions]
---
# Write tests following conventions

Test command: `{{test_command}}`

1. Find the nearest existing test for similar code (Grep) and mirror its structure and naming.
2. Cover the happy path, edge cases and failure modes.
3. Run `{{test_command}}`; fix until green. Do not change production code to pass tests; report it.

## Conventions
{{conventions}}

---
id: command/test-gap
kind: command
version: 1.0.0
when: facts.tests.present
description: "Find untested code in a path or the current diff. Invoke with /test-gap [path]."
whenToUse: "on demand: find missing tests"
manualOnly: true
slots: [test_command]
---
# /test-gap
Find untested behaviour in $ARGUMENTS (default: current diff). Run `{{test_command}}` for context. List gaps as `path:line | priority | missing case`.

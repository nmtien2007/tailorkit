---
id: command/plan-feature
kind: command
version: 1.0.0
when: always
description: "Plan a feature before coding: scope, files, risks, tests. Invoke with /plan-feature <feature>."
whenToUse: "on demand: plan a feature"
manualOnly: true
slots: []
---
# /plan-feature
Plan: $ARGUMENTS
Output: goal (1 line), files to touch (`path`), architecture impact, risks, test plan, open questions (`ASK`). Do not write code.

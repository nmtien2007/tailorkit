---
id: command/review
kind: command
version: 1.0.1
when: always
description: "Manually run a review of the current diff or given files. Invoke with /review."
whenToUse: "on demand: review current changes"
manualOnly: true
slots: []
---
# /review
Review $ARGUMENTS (default: the current git diff) using the `reviewer` agent if available, otherwise inline.
Report the conclusion first, then findings as `path:line | high|med|low | issue -> fix`.

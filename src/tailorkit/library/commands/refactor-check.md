---
id: command/refactor-check
kind: command
version: 1.0.1
when: always
description: "Check whether a refactor is safe and in scope before starting. Invoke with /refactor-check <target>."
whenToUse: "on demand: assess a refactor"
manualOnly: true
slots: []
---
# /refactor-check
Assess refactoring $ARGUMENTS: callers (Grep), test coverage, behaviour risks, forbidden paths, smallest safe steps. Report the conclusion first, then findings as `path:line | high|med|low | issue -> fix`; do not edit.

---
id: command/question
kind: command
version: 1.0.0
when: always
description: "Record an open question in the project wiki. Invoke with /question <question>."
whenToUse: "on demand: record an open question"
manualOnly: true
slots: []
---
# /question
Append to `docs/ai/wiki/open-questions.md`: next `Q-xxx | date | $ARGUMENTS | who answers | open`. Refresh `index.md`.

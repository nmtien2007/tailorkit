---
id: command/decide
kind: command
version: 1.0.0
when: always
description: "Record a decision in the project wiki. Invoke with /decide <decision> -- <why>."
whenToUse: "on demand: record a decision"
manualOnly: true
slots: []
---
# /decide
Append to `docs/ai/wiki/decisions.md`: next `D-xxx | date | $ARGUMENTS | why | active`. If it replaces a decision, mark the old one `superseded D-xxx`. Refresh `index.md`.

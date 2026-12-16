---
id: command/explain-module
kind: command
version: 1.0.0
when: always
description: "Explain a module: purpose, API, dependencies. Invoke with /explain-module <path>."
whenToUse: "on demand: explain a module"
manualOnly: true
slots: []
---
# /explain-module
Explain $ARGUMENTS: purpose (1 line), public API with `path:line`, dependencies, tests. Use the `map-module` skill or `explorer` agent.

---
id: skill/map-module
kind: skill
version: 1.0.0
when: always
description: "Summarize a module's purpose, public API and dependencies. Use when you need to understand a module before changing it."
whenToUse: "before working in an unfamiliar module"
slots: [modules_list]
---
# Map a module

Known modules:
{{modules_list}}

1. Read `code_graph/codebase-map.md` if present, then the module's entry files.
2. Return: purpose (1 line), public API (names with `path:line`), inbound/outbound dependencies, tests location.
If the map contradicts the code, trust the code.

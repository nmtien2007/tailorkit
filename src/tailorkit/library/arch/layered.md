---
id: arch/layered
kind: rule
version: 1.0.0
when: arch.style == 'layered'
description: "Layered architecture rules"
slots: []
---
# Layered architecture
- Calls go downward only: controllers -> services -> repositories.
- Controllers contain no business logic; repositories contain no business rules.
- No layer skips another (controllers do not call repositories directly).
- Cross-cutting code (logging, auth) goes through shared modules, not copy-paste.

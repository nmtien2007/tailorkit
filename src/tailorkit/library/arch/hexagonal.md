---
id: arch/hexagonal
kind: rule
version: 1.0.0
when: arch.style == 'hexagonal'
description: "Hexagonal (ports and adapters) rules"
slots: []
---
# Hexagonal architecture
- The core (domain + application) depends on ports (interfaces) only.
- Adapters implement ports and may depend on the core, never the reverse.
- Frameworks, databases and HTTP stay in adapters.
- Each external dependency gets its own port.

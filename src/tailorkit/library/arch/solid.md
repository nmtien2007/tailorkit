---
id: principles/solid
kind: rule
version: 1.0.0
when: arch.solid != 'relaxed'
description: "SOLID principles with project thresholds"
slots: [solid_thresholds]
---
# SOLID
Thresholds: {{solid_thresholds}}
- Single responsibility: one reason to change per class/module.
- Open/closed: extend by adding code, not editing stable switches.
- Liskov: subtypes honour the base contract.
- Interface segregation: small, role-specific interfaces.
- Dependency inversion: depend on abstractions at layer boundaries.

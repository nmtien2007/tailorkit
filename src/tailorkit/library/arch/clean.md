---
id: arch/clean
kind: rule
version: 1.0.0
when: arch.style == 'clean'
description: "Clean Architecture dependency rules"
slots: [architecture_summary]
---
# Clean Architecture
- Dependencies point inward only: infrastructure/presentation -> application -> domain.
- `domain` imports nothing from `application`, `infrastructure` or frameworks.
- Use cases live in `application`; they depend on interfaces (ports) defined inward.
- Do not pass ORM entities or framework DTOs across layer boundaries; map at the boundary.
- A new import that points outward is a violation: report it, do not "fix" by moving it silently.

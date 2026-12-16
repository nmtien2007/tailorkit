---
id: arch/ddd
kind: rule
version: 1.0.0
when: arch.ddd != 'none'
description: "Domain-Driven Design rules"
slots: [bounded_contexts]
---
# Domain-Driven Design
- Bounded contexts:
{{bounded_contexts}}
- No direct imports between contexts; integrate through published interfaces or domain events.
- Change aggregate state only through the aggregate root; keep invariants inside it.
- Prefer value objects over primitives for domain concepts; keep entities behavioural, not anemic.
- Use the project's ubiquitous language in names (see `docs/ai/architecture.md`).

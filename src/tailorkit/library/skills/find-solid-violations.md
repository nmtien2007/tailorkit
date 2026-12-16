---
id: skill/find-solid-violations
kind: skill
version: 1.0.0
when: arch.solid != 'relaxed'
description: "Find SOLID violations such as large classes, wide constructors and leaky abstractions. Use when reviewing design or before refactoring."
whenToUse: "design review, before a refactor"
slots: [solid_thresholds]
---
# Find SOLID violations

Thresholds: {{solid_thresholds}}

Look for: classes with several reasons to change (S); switch/if chains on type (O); subtypes breaking base contracts (L); fat interfaces (I); high-level code constructing low-level details (D).
Report `path:line | severity | principle -> fix` (core/report-format). Suggest only; do not edit.

---
id: skill/migration-guard
kind: skill
version: 1.0.0
when: facts.hasMigrations
description: "Check a database migration for reversibility, data loss and lock risk. Use when a change adds or edits a migration."
whenToUse: "any change touching migrations"
slots: [migration_paths]
---
# Migration guard

Migration locations: {{migration_paths}}

Check: reversible down/rollback; no silent data loss; safe on large tables; ordering. Destructive changes need the user's decision (core/escalation).
Report `path:line | severity | issue -> fix`.

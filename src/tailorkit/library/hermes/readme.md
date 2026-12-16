---
id: hermes/readme
kind: doc
version: 1.0.0
slots: []
---
## Hermes Agent
Generated from the Hermes documentation and not yet tried against a real install: check these steps.

1. The project must be a git checkout: Hermes looks for `.agents/skills/` at the folder that holds `.git`.
2. Run `hermes skills trust` in the project root. Without it the project skills are not loaded.
3. Start Hermes in the project. Each skill is also a slash command, for example `/review src/`.
4. `.hermes.md`, `HERMES.md` or `AGENTS.override.md` take priority over `AGENTS.md`: if you have one, merge the content into it.

Limits compared with Claude Code: write scopes and read-only roles are instructions, not enforced, and Hermes may load a command skill on its own.

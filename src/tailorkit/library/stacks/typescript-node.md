---
id: stack/typescript-node
kind: doc
version: 1.0.0
when: facts.languages[0].name in ('typescript','javascript')
description: "TypeScript/Node conventions"
slots: []
---
- Strict TypeScript; avoid `any`; prefer `unknown` plus narrowing.
- Async/await over raw promise chains; always handle rejections.
- Keep modules small; named exports; no circular imports.
- Tests sit next to code (`*.spec.ts` / `*.test.ts`) or under `test/`.

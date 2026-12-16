---
id: stack/python
kind: doc
version: 1.0.0
when: facts.languages[0].name == 'python'
description: "Python conventions"
slots: []
---
- Type hints on public functions; follow PEP 8 and the configured formatter/linter.
- Explicit exceptions, no bare `except`; no mutable default arguments.
- Use `pathlib`; keep I/O at the edges.
- Tests under `tests/` named `test_*.py` (pytest style).

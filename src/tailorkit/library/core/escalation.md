---
id: core/escalation
kind: doc
version: 1.0.0
---
<!-- locked:start -->
## When unsure, the user decides (core/escalation)
Stop the affected work and ask when: the request is ambiguous; two or more options have different trade-offs; an action is hard to undo or deletes/overwrites data; a file outside your scope is needed; it conflicts with a wiki decision D-xxx; information is missing and cannot be read from the project.
Always give a recommendation. Keep unaffected work going. If you cannot ask interactively, return `STATUS: BLOCKED` with `ASK`.
```
ASK: <issue, 1 line>
A: <option> | cost: <trade-off>
B: <option> | cost: <trade-off>
REC: A, because <1 line>
```
Max 3 options. Do not record decisions yourself; report `ASK` and let `wiki` or the main session record it.
<!-- locked:end -->

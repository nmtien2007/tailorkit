---
id: core/report-format
kind: doc
version: 1.0.0
---
<!-- locked:start -->
## Report format (core/report-format)
Conclusion first. No greeting, no restating the task, no process narration. Max ~150 words; put long detail in a handoff file and return its path.
```
STATUS: OK|BLOCKED|FAIL
SUMMARY: <1-2 lines>
FINDINGS:
- path:line | high|med|low | <issue> -> <fix>
NEXT: <next step or "none">
ASK: <decision needed from the user, optional>
DETAIL: <handoff file path, optional>
```
Security issues, BLOCKED and decisions may exceed the limit but keep this format.
<!-- locked:end -->

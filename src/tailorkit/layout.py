"""Where the shipped files that are not agents or skills go.

The library and renderers write the Claude Code layout: CLAUDE.md, `docs/ai/` and `code_graph/` at the project root,
everything else under `.claude/`. A toolkit without Claude Code (Hermes only) must not create `.claude/`, so its
paths and texts are moved to neutral places with `for_targets`.
"""
from __future__ import annotations

from collections.abc import Callable

# (Claude Code layout, neutral layout). Also covers the text of the shipped refresh script.
_NEUTRAL = (
    ("HERE.parents[2]  # .claude/tools", "HERE.parents[1]  # tools"),
    (".claude/tools/codemap", "tools/codemap"),
    (".claude/tailorkit/", ".tailorkit/"),
    (".claude/README-INSTALL.md", "README-INSTALL.md"),
    (".claude/MERGE-REPORT.md", "MERGE-REPORT.md"),
    (".claude/_merge/", "_merge/"),
)


def _neutral(text: str) -> str:
    for claude, neutral in _NEUTRAL:
        text = text.replace(claude, neutral)
    return text


def for_targets(targets: list[str]) -> Callable[[str], str]:
    """A function that rewrites a path or a text for these targets."""
    return (lambda text: text) if "claude-code" in targets else _neutral

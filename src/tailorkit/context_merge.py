"""The project's own CLAUDE.md / AGENTS.md is kept word for word; only what it does not say yet is appended.

The appended part sits between markers, so a later export replaces it instead of adding it twice."""
from __future__ import annotations

import re

from .library import LOCKED_RE

START, END = "<!-- tailorkit:start -->", "<!-- tailorkit:end -->"
_ADDED_RE = re.compile(rf"\n*{START}.*?{END}\n?", re.S)
_EMPTY = ("_Not specified", "None declared", "None detected", "- None.")
_DEFAULTS = "Suggested defaults"   # generic advice has no place in a file the user wrote


def _token(line: str) -> str:
    """What a line is about: the file or command it names, else the line itself."""
    found = re.search(r"@([\w./-]*\w)", line) or re.search(r"`([^`]+)`", line)
    return found.group(1) if found else line.lstrip("- ").strip()


def _section(heading: str, lines: list[str], theirs: str, refresh_cmd: str) -> str:
    """The part of one generated section that the user's file lacks; empty when there is none."""
    if heading.startswith("## Roles"):   # instructions that only work as a whole
        return "" if heading in theirs else "\n".join([heading, *lines]).rstrip()
    if heading.startswith("## Keeping the codebase map"):
        return "" if refresh_cmd in theirs else "\n".join([heading, *lines]).rstrip()
    kept: list[str] = []
    for line in lines:
        if line.startswith(_DEFAULTS):
            break
        if line.strip() and not any(mark in line for mark in _EMPTY) and _token(line) not in theirs:
            kept.append(line)
    return "\n".join([heading, *kept]) if kept else ""


def combine(theirs: str, generated: str, refresh_cmd: str) -> str:
    """`theirs` with the missing parts of `generated` appended; `theirs` itself when nothing is missing."""
    own = _ADDED_RE.sub("\n", theirs).rstrip("\n")
    sections: list[tuple[str, list[str]]] = []
    for line in LOCKED_RE.sub("", generated).splitlines():
        if line.startswith("## "):
            sections.append((line, []))
        elif sections:   # the title and the language line stay out
            sections[-1][1].append(line)
    parts = [text for heading, lines in sections if (text := _section(heading, lines, own, refresh_cmd))]
    parts += [block for block in LOCKED_RE.findall(generated) if block not in own]
    if not parts:
        return own + "\n"
    added = "\n\n".join([START, *parts, END])
    return f"{own}\n\n{added}\n"

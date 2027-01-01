"""Renderer registry. Each renderer declares a capability table (SPEC 8.1); missing ones are never dropped silently."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class RenderedFile:
    path: str
    content: str
    kind: str                 # agent|skill|command|rule|context|doc|wiki|hook|mcp
    target: str               # claude-code|copilot|hermes|shared
    origin: str = "template"  # template|custom|imported
    templates: list[str] = field(default_factory=list)   # "id@version"
    locked: list[str] = field(default_factory=list)      # expected locked blocks (exact text)
    user_owned: bool = False
    item: str | None = None   # "<kind>:<name>" of the plan item this file belongs to
    changed: bool = True      # False: already in the project as it is, so not shipped
    suggested: str | None = None   # set on files the user may rewrite: the text as generated


@dataclass
class RenderResult:
    files: list[RenderedFile]
    warnings: list[str] = field(default_factory=list)
    roster: list[str] = field(default_factory=list)       # "agent:name", ...
    estimates: dict[str, Any] = field(default_factory=dict)


class UnsupportedTarget(NotImplementedError):
    pass


def render(spec: dict[str, Any], plan: dict[str, Any]) -> RenderResult:
    from .claude_code import render_claude_code
    from .hermes import render_hermes

    renderers = {"claude-code": render_claude_code, "hermes": render_hermes}
    for target in spec["targets"]:
        if target not in renderers:
            raise UnsupportedTarget(f"target '{target}' is not implemented yet (its formats still need verification, SPEC 8.1)")
    merged = RenderResult(files=[])
    shared: set[str] = set()
    for target in sorted(spec["targets"]):
        r = renderers[target](spec, plan)
        for f in r.files:
            if f.target == "shared":
                if f.path in shared:
                    continue
                shared.add(f.path)
            merged.files.append(f)
        merged.warnings.extend(w for w in r.warnings if w not in merged.warnings)
        merged.roster = r.roster
        for key, value in r.estimates.items():
            if key == "files":
                merged.estimates.setdefault("files", {}).update(value)
            elif key == "handoff_round":
                merged.estimates[key] = value
            else:
                merged.estimates[key] = merged.estimates.get(key, 0) + value
    merged.files.sort(key=lambda f: f.path)
    merged.estimates["total"] = sum(merged.estimates.get("files", {}).values())
    return merged

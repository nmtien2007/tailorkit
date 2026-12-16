"""Inventory of AI config already in the project (SPEC 3.9). Metadata only, never bodies."""
from __future__ import annotations

import re
from pathlib import PurePosixPath
from typing import Any

import yaml

from ..security import AI_CONFIG_DENY, is_secret_path
from .safefs import SafeRoot

KNOWN_KEYS = {
    "agent": {"name", "description", "tools", "disallowedtools", "model", "permissionmode", "maxturns", "skills",
              "memory", "isolation", "omitclaudemd", "color", "effort", "hooks", "mcpservers"},
    "skill": {"name", "description", "when_to_use", "allowed-tools", "disable-model-invocation", "user-invocable",
              "context", "agent", "paths", "argument-hint", "model", "effort", "hooks", "license", "metadata"},
    "command": {"name", "description", "allowed-tools", "argument-hint", "model", "disable-model-invocation", "mode", "tools", "agent"},
    "rule": {"paths", "description", "applyto"},
    "context": {"applyto", "description"},
}
_FM_RE = re.compile(r"\A---\r?\n(.*?)\r?\n---\r?\n?(.*)\Z", re.S)


def _split(text: str) -> tuple[dict[str, Any] | None, str, bool]:
    """(frontmatter, body, broken)"""
    m = _FM_RE.match(text)
    if not m:
        return {}, text, False
    try:
        data = yaml.safe_load(m.group(1))
    except yaml.YAMLError:
        return None, m.group(2), True
    return (data if isinstance(data, dict) else {}), m.group(2), not isinstance(data, (dict, type(None)))


def _tools(v: Any) -> list[str]:
    if isinstance(v, str):
        v = [t.strip() for t in v.split(",")]
    if isinstance(v, list):
        return sorted({str(t) for t in v if str(t).strip()})
    return []


MIN_INFERRED_NAME_LENGTH = 4
REFERENCING_KINDS = ("agent", "skill", "command")
FLAG_NAMES = (
    "claudeMd", "claudeAgents", "claudeSkills", "copilotInstructions", "copilotAgents", "agentsMd", "agentsSkills", "hermesSkills")
SKILL_DIRS = ((".claude/skills", "claude-code", "claudeSkills"), (".agents/skills", "hermes", "agentsSkills"),
              (".hermes/skills", "hermes", "hermesSkills"))


def _describe_item(kind: str, name: str, rel: str, target: str, text: str, fm: dict[str, Any]) -> dict[str, Any]:
    """The metadata kept for one AI config file (never its body)."""
    item: dict[str, Any] = {"kind": kind, "name": name, "path": rel, "target": target, "bytes": len(text.encode("utf-8"))}
    if isinstance(fm.get("name"), str) and fm["name"].strip():
        item["name"] = fm["name"].strip()[:200]
    description = fm.get("description")
    if isinstance(description, str) and description.strip():
        item["description"] = " ".join(description.split())[:2000]
    if (tools := _tools(fm.get("tools", fm.get("allowed-tools")))):
        item["tools"] = tools
    known = KNOWN_KEYS.get(kind, set())
    if (unknown := sorted(str(k) for k in fm if str(k).lower() not in known)):
        item["unknownKeys"] = [u[:100] for u in unknown]
    declared = fm.get("skills") if isinstance(fm.get("skills"), list) else []
    item["references"] = [{"name": str(s)[:200], "type": "declared"} for s in declared]
    return item


class _Inventory:
    """Reads AI config files from the project and records their metadata, skipping secrets."""

    def __init__(self, root: SafeRoot, warnings: list[str]) -> None:
        self.root = root
        self.warnings = warnings
        self.items: list[dict[str, Any]] = []
        self.bodies: dict[str, str] = {}
        self.flags = dict.fromkeys(FLAG_NAMES, False)

    def add(self, kind: str, name: str, rel: str, target: str) -> None:
        if is_secret_path(rel) or PurePosixPath(rel).name in AI_CONFIG_DENY:
            return
        text = self.root.read_text(rel)
        if text is None:
            self.warnings.append(f"cannot read AI config file: {rel}")
            return
        fm, body, broken = _split(text)
        if fm is None or broken:
            self.warnings.append(f"invalid frontmatter in {rel}")
            fm = fm or {}
        self.items.append(_describe_item(kind, name, rel, target, text, fm))
        self.bodies[rel] = body

    def markdown_files(self, rel_dir: str) -> list[str]:
        return [n for n, is_dir in self.root.list_dir(rel_dir) if not is_dir and n.lower().endswith(".md")]

    def add_markdown_dir(self, rel_dir: str, kind: str, target: str, flag: str | None = None,
                         strip: tuple[str, ...] | None = None) -> None:
        """Every .md file in `rel_dir`. The item name is the file stem, or the name minus the first matching `strip` suffix."""
        for n in self.markdown_files(rel_dir):
            if flag:
                self.flags[flag] = True
            self.add(kind, _strip_suffixes(n, strip), f"{rel_dir}/{n}", target)

    def add_single_file(self, rel: str, name: str, target: str, flag: str) -> None:
        if self.root.exists(rel):
            self.flags[flag] = True
            self.add("context", name, rel, target)

    def add_skill_dirs(self) -> None:
        for base, target, flag in SKILL_DIRS:
            for n, is_dir in self.root.list_dir(base):
                if is_dir and self.root.exists(f"{base}/{n}/SKILL.md"):
                    self.flags[flag] = True
                    self.add("skill", n, f"{base}/{n}/SKILL.md", target)


def _strip_suffixes(file_name: str, suffixes: tuple[str, ...] | None) -> str:
    if suffixes is None:
        return PurePosixPath(file_name).stem
    for suffix in suffixes:
        file_name = file_name.removesuffix(suffix)
    return file_name


def _add_inferred_references(items: list[dict[str, Any]], bodies: dict[str, str]) -> None:
    """Another item's name mentioned in this item's body counts as an inferred reference."""
    names = {i["name"] for i in items if i["kind"] in REFERENCING_KINDS and len(i["name"]) >= MIN_INFERRED_NAME_LENGTH}
    for item in items:
        body = bodies.get(item["path"], "")
        declared = {r["name"] for r in item["references"]}
        for name in sorted(names):
            if name != item["name"] and name not in declared and re.search(rf"(?<![\w-]){re.escape(name)}(?![\w-])", body):
                item["references"].append({"name": name, "type": "inferred"})
        if not item["references"]:
            del item["references"]


def scan(root: SafeRoot, warnings: list[str]) -> tuple[list[dict[str, Any]], dict[str, bool]]:
    inv = _Inventory(root, warnings)
    inv.add_single_file("CLAUDE.md", "CLAUDE.md", "claude-code", "claudeMd")
    inv.add_single_file("AGENTS.md", "AGENTS.md", "shared", "agentsMd")
    inv.add_markdown_dir(".claude/agents", "agent", "claude-code", flag="claudeAgents")
    inv.add_markdown_dir(".claude/commands", "command", "claude-code")
    inv.add_markdown_dir(".claude/rules", "rule", "claude-code")
    inv.add_skill_dirs()
    inv.add_single_file(".github/copilot-instructions.md", "copilot-instructions", "copilot", "copilotInstructions")
    inv.add_markdown_dir(".github/instructions", "rule", "copilot")
    inv.add_markdown_dir(".github/agents", "agent", "copilot", flag="copilotAgents", strip=(".agent.md", ".md"))
    inv.add_markdown_dir(".github/prompts", "command", "copilot", strip=(".prompt.md", ".md"))
    _add_inferred_references(inv.items, inv.bodies)
    inv.items.sort(key=lambda i: i["path"])
    return inv.items, inv.flags

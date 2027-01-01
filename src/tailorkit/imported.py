"""Agents, skills and commands already in the project, as plan items.

They are the user's own: shown, simulated and editable, but only shipped (under `_merge/`) once edited.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

import yaml

from . import flow
from .renderers import RenderedFile
from .renderers.common import front_matter
from .scanner.result import ScanError
from .scanner.safefs import SafeRoot

# folder -> target whose tool reads it. The inventory comes from the client, so nothing else is ever opened.
FOLDERS = {".claude/agents/": "claude-code", ".claude/commands/": "claude-code", ".claude/skills/": "claude-code",
           ".agents/skills/": "hermes", ".hermes/skills/": "hermes"}
MAX_BYTES = 200_000
MAX_DESCRIPTION = 300
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
_PARTS_RE = re.compile(r"\A(---\r?\n(.*?)\r?\n---\r?\n)(.*)\Z", re.S)


def _listed(value: Any) -> list[str]:
    """A frontmatter list, written as YAML or as comma-separated text."""
    parts = value.split(",") if isinstance(value, str) else value if isinstance(value, list) else []
    return list(dict.fromkeys(t for t in (str(p).strip()[:40] for p in parts) if t))


@dataclass
class ImportedFile:
    kind: str                      # agent|skill|command
    name: str
    path: str
    target: str
    text: str
    header: str                    # the frontmatter block exactly as written, "" when there is none
    meta: dict[str, Any] = field(default_factory=dict)
    body: str = ""
    uploaded: bool = False          # not in the project: it has to be shipped

    @property
    def description(self) -> str:
        first_line = next((line.strip("# ").strip() for line in self.body.splitlines() if line.strip()), "")
        return " ".join(str(self.meta.get("description") or first_line).split())[:MAX_DESCRIPTION]

    @property
    def when_to_use(self) -> str:
        return " ".join(str(self.meta.get("when_to_use") or "").split())[:MAX_DESCRIPTION] or self.description

    @property
    def tools(self) -> list[str]:
        return _listed(self.meta.get("tools", self.meta.get("allowed-tools")))

    @property
    def skills(self) -> list[str]:
        return _listed(self.meta.get("skills"))

    @property
    def rewritable(self) -> bool:
        """Frontmatter that cannot be parsed is never rewritten: that would drop whatever it holds."""
        return bool(self.meta) or not self.header


def _parse(kind: str, name: str, path: str, target: str, text: str) -> ImportedFile:
    header, raw, body = "", "", text
    if (match := _PARTS_RE.match(text)):
        header, raw, body = match.groups()
    try:
        meta = yaml.safe_load(raw) if raw else {}
    except yaml.YAMLError:
        meta = {}
    meta = meta if isinstance(meta, dict) else {}
    # a manual-only skill is how a command is written today
    if kind == "skill" and meta.get("disable-model-invocation") is True:
        kind = "command"
    return ImportedFile(kind, name, path, target, text, header, meta, body)


def read_imported(spec: dict[str, Any]) -> tuple[list[ImportedFile], list[str]]:
    """(files of the selected targets, notes about the ones left out)."""
    inventory = [i for i in spec.get("existingToolkit", []) if i["kind"] in ("agent", "skill", "command")]
    if not inventory or not spec["project"]["path"]:
        return [], []
    try:
        root = SafeRoot(spec["project"]["path"])
    except ScanError:
        return [], []
    files: list[ImportedFile] = []
    notes: list[str] = []
    for item in inventory:
        path = item["path"]
        target = next((t for folder, t in FOLDERS.items() if path.startswith(folder)), None)
        if target not in spec["targets"] or not path.endswith(".md"):
            continue
        if not NAME_RE.match(item["name"]):
            notes.append(f"Not imported: {path} (name '{item['name'][:60]}' must be lowercase letters, digits and hyphens).")
            continue
        if (text := root.read_text(path, MAX_BYTES)) is None:
            notes.append(f"Not imported: {path} could not be read.")
            continue
        files.append(_parse(item["kind"], item["name"], path, target, text))
    return files, notes


def _flow_changes(uses: list[str], source: ImportedFile, changes: dict[str, Any], plan_skills: set[str]) -> None:
    """Frontmatter an agent needs for its links."""
    # skills that are not part of the plan (a plugin's, say) were not on the canvas, so they stay
    skills = [s for s in source.skills if s not in plan_skills] + flow.names(uses, "skill")
    if set(skills) != set(source.skills):
        changes["skills"] = skills
    tools = changes.get("tools") or ", ".join(source.tools)
    if flow.names(uses, "agent") and tools and not {"Agent", "Task"} & set(source.tools):
        changes["tools"] = f"{tools}, Agent"


def render_imported(item: dict[str, Any], source: ImportedFile, plan_skills: set[str] = frozenset()) -> RenderedFile:
    """The user's file, unchanged unless they edited it; only the edited fields and links are rewritten."""
    changes: dict[str, Any] = {}
    if item.get("edited"):
        if item.get("description", "") != source.description:
            changes["description"] = item["description"]
        if source.kind != "agent" and item.get("whenToUse", "") != source.when_to_use:
            changes["when_to_use"] = item["whenToUse"]
        if source.kind == "agent" and item.get("tools", []) != source.tools:
            changes["tools"] = ", ".join(item.get("tools", []))
    header, body = source.header, source.body
    uses = item.get("uses")
    if uses is not None and source.kind == "agent":
        _flow_changes(uses, source, changes, plan_skills)
    if changes and source.rewritable:
        meta = {**source.meta, **changes}
        header = front_matter({k: v for k, v in meta.items() if not (k == "skills" and v == [])})
    if item.get("body"):
        body = item["body"].strip() + "\n"
    if uses is not None and source.kind != "skill":
        body = flow.apply(body, flow.body_refs(source.kind, uses), source.target)
    edited = header != source.header or body != source.body
    return RenderedFile(source.path, header + body if edited else source.text, source.kind, source.target, origin="imported",
                        user_owned=True, item=f"{source.kind}:{source.name}", changed=edited or source.uploaded)

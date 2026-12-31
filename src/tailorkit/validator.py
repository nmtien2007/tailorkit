"""Validator (SPEC section 9): catches what Claude Code would silently ignore, plus Tailorkit's own rules."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

import yaml

from . import flow
from .library import Library, load_library
from .renderers import RenderedFile, RenderResult
from .security import find_secrets, looks_absolute

AGENT_DESC_BUDGET_TOKENS = 15_000
SKILL_DESC_MAX = 1536
SKILL_MAX_LINES = 500
CLAUDE_MD_MAX_LINES = 200
HERMES_CONTEXT_MAX_CHARS = 20_000
HERMES_SKILL_MAX_CHARS = 24_000
ORCH_BRIEF_MAX_WORDS = 100
MAX_AGENT_DEPTH = 3
WRITE_TOOLS = {"Write", "Edit", "Bash", "NotebookEdit"}
GENERIC_DESC = re.compile(r"^(helper|agent|assistant|tool|helps?|does things)\.?$", re.I)
ROSTER_RE = re.compile(r"<!-- roster:start[^>]*-->\n(.*?)\n<!-- roster:end -->", re.S)
_FM_RE = re.compile(r"\A---\n(.*?)\n---\n?(.*)\Z", re.S)
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
PROTOCOL_REFERENCES = ("core/report-format", "core/escalation")


# Stable rule code -> what to do about it (surfaced as `fix` in Issue.to_dict()).
FIX_HINTS: dict[str, str] = {
    "absolute-path": "Use a path relative to the project root.",
    "absolute-path-leak": "Replace the machine-specific absolute path with a relative one.",
    "agents-md-long": "Move detail into referenced files and keep AGENTS.md short.",
    "claude-md-long": "Move detail into referenced files and keep CLAUDE.md short.",
    "custom-bash": "Review the custom Bash permission or remove it.",
    "description-budget": "Shorten agent descriptions or drop agents from the plan.",
    "duplicate-name": "Give each item a unique name.",
    "flow-broken-link": "Switch the item on again or remove the link.",
    "flow-cycle": "Remove one of the links so the agents stop calling each other.",
    "flow-too-deep": "Call the last agent from an earlier step instead.",
    "frontmatter": "Add valid YAML frontmatter delimited by --- lines.",
    "name-description": "Set both `name` and `description` in the frontmatter.",
    "name-format": "Use lowercase letters, digits and hyphens only (max 64 chars).",
    "orchestrator-brief": "Shorten the orchestrator brief.",
    "protocol-missing": "Reference core/report-format and core/escalation in the file.",
    "roster-missing": "Regenerate the roster block from the plan.",
    "roster-out-of-sync": "Regenerate the roster block from the plan.",
    "scope-overlap": "Narrow the scope globs so two agents do not own the same files.",
    "secret-in-output": "Remove the secret from the source text and rotate it.",
    "similar-description": "Make the descriptions distinct so routing is unambiguous.",
    "skill-description-long": "Shorten description / when_to_use.",
    "skill-too-long": "Move detail into references/.",
    "template-unknown": "Pick a template that exists in the library.",
    "tools-unset": "Declare the tools the agent needs.",
    "vague-description": "Describe concretely when the item should be used.",
    "zip-too-large": "Drop items or shorten content to fit the size limit.",
}


@dataclass(frozen=True)
class Issue:
    level: str   # error | warning
    code: str
    path: str
    message: str

    def to_dict(self) -> dict[str, str]:
        """Machine-readable form: stable `code` plus a `fix` hint when one is known."""
        d = {"level": self.level, "code": self.code, "path": self.path, "message": self.message}
        fix = FIX_HINTS.get(self.code)
        if fix:
            d["fix"] = fix
        return d


def _frontmatter(text: str) -> tuple[dict[str, Any] | None, str]:
    m = _FM_RE.match(text)
    if not m:
        return None, text
    try:
        data = yaml.safe_load(m.group(1))
    except yaml.YAMLError:
        return None, m.group(2)
    return (data if isinstance(data, dict) else None), m.group(2)


def _static_prefix(glob: str) -> str:
    return re.split(r"[*?\[]", glob, maxsplit=1)[0].rstrip("/")


def _scopes_overlap(a: str, b: str) -> bool:
    if a == b:
        return True
    pa, pb = _static_prefix(a), _static_prefix(b)
    if not pa or not pb:
        return a.startswith("**") and b.startswith("**") and a == b
    return pa == pb or pa.startswith(pb + "/") or pb.startswith(pa + "/")


def _error(code: str, path: str, message: str) -> Issue:
    return Issue("error", code, path, message)


def _warning(code: str, path: str, message: str) -> Issue:
    return Issue("warning", code, path, message)


def _missing_protocol(f: RenderedFile, noun: str) -> list[Issue]:
    return [_error("protocol-missing", f.path, f"{noun} does not reference {needle}")
            for needle in PROTOCOL_REFERENCES if needle not in f.content]


def _check_hermes_file(f: RenderedFile, without_rules: set[str]) -> list[Issue]:
    issues = []
    if len(f.content) > HERMES_SKILL_MAX_CHARS:
        issues.append(_warning(
            "skill-too-long", f.path, f"SKILL.md is over {HERMES_SKILL_MAX_CHARS} characters: move detail to references/"))
    if f.kind == "agent" and f.item not in without_rules and any(n not in f.content for n in PROTOCOL_REFERENCES):
        issues.append(_error("protocol-missing", f.path, "role does not reference core/report-format and core/escalation"))
    return issues


def _check_claude_agent(f: RenderedFile, fm: dict[str, Any], lib: Library, edited_items: set[str],
                        without_rules: set[str]) -> list[Issue]:
    tools = {t.strip() for t in str(fm.get("tools", "")).split(",") if t.strip()}
    issues = []
    if not tools:
        issues.append(_warning("tools-unset", f.path, "no tools declared: the agent would inherit every tool"))
    issues += _check_tools(f, tools, lib, edited=f.item in edited_items)
    return issues if f.item in without_rules else issues + _missing_protocol(f, "agent")


def _check_claude_skill(f: RenderedFile, fm: dict[str, Any], desc: str) -> list[Issue]:
    issues = []
    if len(desc) + len(str(fm.get("when_to_use", ""))) > SKILL_DESC_MAX:
        issues.append(_warning(
            "skill-description-long", f.path, f"description + when_to_use exceed {SKILL_DESC_MAX} chars (truncated by Claude Code)"))
    if f.content.count("\n") + 1 >= SKILL_MAX_LINES:
        issues.append(_warning("skill-too-long", f.path, f"SKILL.md has {SKILL_MAX_LINES}+ lines: move detail to references/"))
    return issues


def _check_item_files(result: RenderResult, lib: Library, edited_items: set[str],
                      without_rules: set[str] = frozenset()) -> list[Issue]:
    """Frontmatter, names and descriptions of every agent, skill and command file."""
    issues: list[Issue] = []
    names: dict[str, str] = {}
    agent_description_tokens = 0
    for f in result.files:
        if f.kind not in ("agent", "skill", "command"):
            continue
        fm, _ = _frontmatter(f.content)
        if fm is None:
            issues.append(_error("frontmatter", f.path, "missing or invalid YAML frontmatter (the tool would ignore this file silently)"))
            continue
        name, desc = fm.get("name"), (fm.get("description") or "")
        if not name or not desc:
            issues.append(_error("name-description", f.path, "name and description are required"))
            continue
        if ":" in name or name.startswith("-") or len(name) > 256 or not NAME_RE.match(name):
            issues.append(_error("name-format", f.path, f"invalid name '{name}' (lowercase, no ':', not starting with '-')"))
        # Hermes keeps roles, skills and commands in one skill namespace
        namespace = "agent" if f.kind == "agent" and f.target != "hermes" else "skill"
        key = f"{f.target}:{namespace}:{name}"
        if key in names:
            issues.append(_error("duplicate-name", f.path, f"name '{name}' also used by {names[key]}"))
        names[key] = f.path
        if GENERIC_DESC.match(desc.strip()) or len(desc.strip()) < 25:
            issues.append(_warning("vague-description", f.path, "description too short or generic for Claude to route correctly"))
        if f.target == "hermes":
            issues += _check_hermes_file(f, without_rules)
        elif f.kind == "agent":
            agent_description_tokens += len(desc) // 4 + 1
            issues += _check_claude_agent(f, fm, lib, edited_items, without_rules)
        else:
            issues += _check_claude_skill(f, fm, desc)
    if agent_description_tokens > AGENT_DESC_BUDGET_TOKENS:
        issues.append(_warning(
            "description-budget", "", f"agent descriptions total ~{agent_description_tokens} tokens (> {AGENT_DESC_BUDGET_TOKENS})"))
    return issues


def _check_imported_files(files: list[RenderedFile], lib: Library) -> list[Issue]:
    """The user's own files: the same checks, as advice only, without Tailorkit's own protocol rule."""
    found = _check_item_files(RenderResult(files), lib, set())
    return [Issue("warning", i.code, i.path, i.message) for i in found if i.code != "protocol-missing"]


def _normalized(description: str) -> str:
    return " ".join(description.lower().split())


def _check_plan_overlaps(plan: dict[str, Any]) -> list[Issue]:
    """Agents that may write the same files, and items that share one description."""
    issues: list[Issue] = []
    scopes = [(it["name"], g) for it in plan["agents"] if it["status"] == "active" for g in it.get("writeScope", [])]
    for i, (name1, glob1) in enumerate(scopes):
        for name2, glob2 in scopes[i + 1:]:
            if name1 != name2 and _scopes_overlap(glob1, glob2):
                issues.append(_warning(
                    "scope-overlap", "", f"agents '{name1}' and '{name2}' may write the same files ({glob1} vs {glob2})"))
    for kind_key in ("agents", "skills", "commands"):
        seen: dict[str, dict[str, Any]] = {}
        for it in plan[kind_key]:
            if it["status"] != "active":
                continue
            description = _normalized(it.get("description", ""))
            for other_name, other in seen.items():
                if description and description == _normalized(other.get("description", "")) and it["origin"] != "template":
                    issues.append(_warning("similar-description", "", f"'{it['name']}' and '{other_name}' have identical descriptions"))
            seen[it["name"]] = it
    return issues


def _check_flow(plan: dict[str, Any]) -> list[Issue]:
    """Links that cannot be written, and agent chains Claude Code would not run."""
    issues: list[Issue] = []
    for key in flow.ALLOWED:
        for it in plan[key]:
            if it["status"] == "active":
                usable = flow.usable(plan, key, it)
                issues += [_warning("flow-broken-link", "", f"'{it['name']}' cannot use {ref}: it is missing, off or not allowed")
                           for ref in it.get("uses", []) if ref not in usable]
    calls = {i["name"]: flow.names(flow.usable(plan, "agents", i), "agent") for i in plan["agents"] if i["status"] == "active"}

    def chain(agent: str, path: tuple[str, ...]) -> tuple[int, bool]:
        """(longest chain of agents starting here, whether it loops)"""
        if agent in path:
            return 0, True
        below = [chain(a, (*path, agent)) for a in calls.get(agent, [])]
        return 1 + max((d for d, _ in below), default=0), any(c for _, c in below)

    results = [chain(a, ()) for a, called in calls.items() if called]
    if any(loops for _, loops in results):
        issues.append(_warning("flow-cycle", "", "some agents call each other in a circle"))
    elif any(depth > MAX_AGENT_DEPTH for depth, _ in results):
        issues.append(_warning(
            "flow-too-deep", "", f"a chain of more than {MAX_AGENT_DEPTH} agents: Claude Code stops nesting there by default"))
    return issues


def _check_context_files(result: RenderResult) -> list[Issue]:
    """Locked regions intact, and the always-loaded context files not too large."""
    issues = [_error("locked-modified", f.path, "a locked region is missing or was modified")
              for f in result.files if any(block not in f.content for block in f.locked)]
    files = {f.path: f for f in result.files}
    claude_md, agents_md = files.get("CLAUDE.md"), files.get("AGENTS.md")
    if claude_md and claude_md.content.count("\n") + 1 >= CLAUDE_MD_MAX_LINES:
        issues.append(_warning("claude-md-long", "CLAUDE.md", f"CLAUDE.md has {CLAUDE_MD_MAX_LINES}+ lines"))
    if agents_md and len(agents_md.content) > HERMES_CONTEXT_MAX_CHARS:
        issues.append(_warning(
            "agents-md-long", "AGENTS.md", f"AGENTS.md is over {HERMES_CONTEXT_MAX_CHARS} characters (Hermes may truncate it)"))
    return issues


def _is_orchestrator(f: RenderedFile) -> bool:
    return f.item == ("skill:orchestrate" if f.target == "hermes" else "agent:orchestrator")


def _check_orchestrators(result: RenderResult) -> list[Issue]:
    """The orchestrator's roster must match the plan (SPEC 3.6) and its brief limit must stay small."""
    issues: list[Issue] = []
    for orch in filter(_is_orchestrator, [f for f in result.files if f.origin != "imported"]):
        match = ROSTER_RE.search(orch.content)
        if not match:
            issues.append(_error("roster-missing", orch.path, "orchestrator has no roster region"))
        else:
            in_file = {line.split(" | ")[0].strip() for line in match.group(1).splitlines() if line.strip()}
            planned = set(result.roster)
            if in_file != planned:
                issues.append(_error("roster-out-of-sync", orch.path,
                                     f"roster differs from plan (missing {sorted(planned - in_file)}, extra {sorted(in_file - planned)})"))
        brief = re.search(r"max ~(\d+) words", orch.content)
        if not brief or int(brief.group(1)) > ORCH_BRIEF_MAX_WORDS:
            issues.append(_warning("orchestrator-brief", orch.path, "orchestrator brief limit missing or above ~100 words"))
    return issues


def _check_shipped_text(texts: dict[str, str], project_path: str) -> list[Issue]:
    """Secrets and absolute machine paths in anything we will ship."""
    issues: list[Issue] = []
    for path, text in texts.items():
        issues += [_error("secret-in-output", path, f"looks like a {label}: export blocked") for label in find_secrets(text)]
        if project_path and project_path in text:
            issues.append(_error("absolute-path-leak", path, "contains the project's absolute path"))
        elif looks_absolute(text):
            issues.append(_warning("absolute-path", path, "contains something that looks like an absolute machine path"))
    return issues


def validate(spec: dict[str, Any], plan: dict[str, Any], result: RenderResult, *, lib: Library | None = None,
             extra_text: dict[str, str] | None = None) -> list[Issue]:
    lib = lib or load_library()
    edited_items = {f"agent:{it['name']}" for it in plan["agents"] if it.get("edited")}
    # custom agents whose standard rules the user switched off
    without_rules = {f"agent:{it['name']}" for it in plan["agents"] if it["origin"] == "custom" and it.get("coreRules") is False}
    shipped_text = {f.path: f.content for f in result.files if f.changed} | (extra_text or {})
    own = [f for f in result.files if f.origin == "imported"]
    generated = RenderResult([f for f in result.files if f.origin != "imported"], roster=result.roster)
    return [
        *_check_item_files(generated, lib, edited_items, without_rules),
        *_check_imported_files(own, lib),
        *_check_plan_overlaps(plan),
        *_check_flow(plan),
        *_check_context_files(result),
        *_check_orchestrators(result),
        *_check_shipped_text(shipped_text, spec["project"]["path"]),
    ]


def _check_tools(f: RenderedFile, tools: set[str], lib: Library, *, edited: bool = False) -> list[Issue]:
    issues: list[Issue] = []
    template_id = next((t.split("@")[0] for t in f.templates if t.startswith("agent/")), None)
    if template_id and lib.has(template_id):
        template = lib.get(template_id)
        declared_reasons = set((template.get("toolReasons") or {}).keys())
        level = "warning" if edited else "error"   # the user's own choice is flagged, not blocked
        for tool in tools & WRITE_TOOLS:
            if tool not in declared_reasons:
                issues.append(Issue(
                    level, "tool-unjustified", f.path, f"{tool} granted without a declared reason in template {template_id}"))
        read_only = not (set(template.get("tools", [])) & WRITE_TOOLS)
        if read_only and tools & WRITE_TOOLS:
            issues.append(Issue(level, "read-only-has-write", f.path, "read-only agent was given write tools"))
    elif f.origin == "template":
        issues.append(_warning("template-unknown", f.path, "template not found in library"))
    if "Bash" in tools and f.origin == "custom":
        issues.append(_warning("custom-bash", f.path, "custom agent has Bash: confirm it needs shell access"))
    return issues


def has_errors(issues: list[Issue]) -> bool:
    return any(i.level == "error" for i in issues)

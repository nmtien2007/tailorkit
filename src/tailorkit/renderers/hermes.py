"""Hermes Agent renderer (SPEC 8.1). Follows the Hermes documentation; not yet verified against a real install.

Hermes has no agent files: agents and commands become project skills, and the main agent delegates to a role with
`delegate_task`, telling the child to read that role's SKILL.md (this does not rely on children discovering skills).
"""
from __future__ import annotations

from typing import Any

from .. import flow
from ..library import Library, eval_when, load_library, render_body
from ..maptool import map_flags
from ..spec import arch_confirmed, context
from . import RenderedFile, RenderResult
from .common import (
    ITEM_KINDS,
    RULE_FILES,
    build_slots,
    bullets,
    core_sections,
    estimate_tokens,
    front_matter,
    item_body,
    qa_is_merged,
    roster_lines,
    scope_text,
    shared_docs,
)

TARGET = "hermes"
SKILL_DIR = ".agents/skills"
RULE_DIR = "docs/ai/rules"
CORE = ["core/agent-base", "core/report-format", "core/escalation"]
ORCHESTRATOR_NAMES = ("orchestrator", "orchestrate")


def _skill_path(name: str) -> str:
    return f"{SKILL_DIR}/{name}/SKILL.md"


def _adapt(body: str) -> str:
    """Rewrite Claude Code specifics of the shared templates."""
    body = body.replace(".claude/rules/", f"{RULE_DIR}/")
    if "$ARGUMENTS" in body:
        body = "`<request>` is the text typed after the command.\n\n" + body.replace("$ARGUMENTS", "<request>")
    return body


def _access(item: dict[str, Any]) -> str:
    tools = set(item.get("tools", []))
    lines = []
    if tools & {"Write", "Edit"}:
        lines.append(f"Edit files only in: {scope_text(item.get('writeScope', []))}.")
    else:
        lines.append("Do not create, edit or delete files.")
    if "Bash" not in tools:
        lines.append("Do not run terminal commands that change anything.")
    return "## Access\n" + "\n".join(f"- {line}" for line in lines) + "\n"


def _describe(kind: str, name: str, description: str) -> str:
    if kind == "agent":
        return f"Role '{name}'. {description}"
    if kind == "command":
        return f"{description.removesuffix(f' Invoke with /{name}.')} Run only when the user types /{name}."
    return description


def _custom_content(kind: str, it: dict[str, Any], slots: dict[str, str], lib: Library) -> tuple[str, str]:
    """(description, body) of a user-defined item."""
    description = it["description"]
    body = it.get("body") and item_body(kind, it, slots, lib, False) or f"# {it['name']}\n{description}\nUse when: {it['whenToUse']}\n"
    return description, _adapt(body)


def _agent_extras(it: dict[str, Any], template_skills: list[str], active: set[str]) -> str:
    """Access rules, plus the skills a Claude Code agent would have preloaded (Hermes cannot preload)."""
    text = "\n" + _access(it)
    also = [s for s in template_skills if s in active]
    if also:
        text += "\nAlso read and follow: " + ", ".join(f"`{_skill_path(s)}`" for s in also) + "\n"
    return text


def _render_item(kind: str, it: dict[str, Any], spec: dict[str, Any], slots: dict[str, str], lib: Library,
                 active: set[str]) -> tuple[RenderedFile, str | None]:
    """One plan item as a Hermes skill file, plus its line in the AGENTS.md role list (agents only)."""
    name = it["name"]
    custom = it["origin"] == "custom"
    if custom:
        description, body = _custom_content(kind, it, slots, lib)
        refs, required, template_skills = [], (CORE if kind == "agent" and it.get("coreRules", True) else []), []
    else:
        template = lib.get(it["template"])
        description = it.get("description") or template.get("description")
        body = _adapt(item_body(kind, it, slots, lib, qa_is_merged(spec)))
        refs, required, template_skills = [template.ref], template.get("requires", []), template.get("skills", [])
    role_line = None
    if (uses := it.get("uses")) is not None and kind != "skill":
        body = flow.apply(body, flow.body_refs(kind, uses), TARGET)
        template_skills = flow.names(uses, "skill")
    if kind == "agent":
        body += _agent_extras(it, template_skills, active)
        role_line = f"`{name}`: {it.get('whenToUse') or description}"
    core_text, core_refs, locked = core_sections(required, lib, slots)
    front = {"name": name, "description": _describe(kind, name, description)}
    file = RenderedFile(_skill_path(name), front_matter(front) + body + core_text, kind, TARGET, origin=it["origin"],
                        templates=refs + core_refs, locked=locked, user_owned=custom or bool(it.get("edited")), item=f"{kind}:{name}")
    return file, role_line


def _render_orchestrate_skill(slots: dict[str, str], lib: Library) -> RenderedFile:
    template = lib.get("hermes/orchestrate")
    front = {"name": "orchestrate", "description": template.get("description")}
    return RenderedFile(_skill_path("orchestrate"), front_matter(front) + render_body(template.body, slots), "skill", TARGET,
                        templates=[template.ref], item="skill:orchestrate")


def _render_rules(spec: dict[str, Any], slots: dict[str, str], lib: Library) -> list[RenderedFile]:
    """Hermes has no path-scoped rules: plain documents that AGENTS.md points to."""
    if not arch_confirmed(spec):
        return []
    ctx = context(spec)
    files = []
    for template_id, file_name in RULE_FILES.items():
        if lib.has(template_id) and eval_when(lib.get(template_id).get("when", "always"), ctx):
            template = lib.get(template_id)
            files.append(RenderedFile(f"{RULE_DIR}/{file_name}.md", render_body(template.body, slots).strip() + "\n", "rule", TARGET,
                                      templates=[template.ref]))
    return files


def _render_agents_md(slots: dict[str, str], lib: Library, roles: list[str], rules: list[RenderedFile],
                      flags: dict[str, Any]) -> RenderedFile:
    template = lib.get("hermes/agents-md")
    safety = lib.get("core/safety-rules")
    rule_list = bullets([f"`{r.path}`" for r in rules], "None.")
    body = render_body(template.body.replace("[[ safety ]]", safety.body.strip()),
                       dict(slots, role_list=bullets(roles, "None."), rule_list=rule_list), flags)
    return RenderedFile("AGENTS.md", body, "context", TARGET, templates=[template.ref, safety.ref], locked=safety.locked_blocks)


def render_hermes(spec: dict[str, Any], plan: dict[str, Any], lib: Library | None = None) -> RenderResult:
    lib = lib or load_library()
    slots = build_slots(spec, plan, lib)
    roster = roster_lines(plan)
    slots["roster"] = "\n".join(line for _, line in roster) or "(no members)"
    active = {i["name"] for k in ("skills", "commands") for i in plan[k] if i["status"] == "active"}
    files: list[RenderedFile] = []
    warnings: list[str] = []
    roles: list[str] = []
    orchestrate = False
    visible = {i["name"] for i in spec.get("existingToolkit", []) if i["target"] == "hermes"}
    own_skills = {(kind, i["name"]) for key, kind in ITEM_KINDS for i in plan[key] if i["name"] in visible}

    for kind_key, kind in ITEM_KINDS:
        for it in plan[kind_key]:
            if it["status"] != "active":
                continue
            name = it["name"]
            if it["origin"] == "imported":
                if (kind, name) not in own_skills:
                    warnings.append(
                        f"Hermes: imported {kind} '{name}' is not copied; Hermes only sees it under {SKILL_DIR}/ or .hermes/skills/.")
            elif it["origin"] == "template" and name in ORCHESTRATOR_NAMES:
                orchestrate = True   # one Hermes skill replaces the planner agent + coordination skill
                if it.get("edited"):
                    warnings.append(f"Hermes: your edits to '{name}' are not used; Hermes gets its own orchestrate skill.")
            else:
                file, role_line = _render_item(kind, it, spec, slots, lib, active)
                files.append(file)
                if role_line:
                    roles.append(role_line)

    if orchestrate:
        files.append(_render_orchestrate_skill(slots, lib))
        roles.append("`orchestrator`: use the `orchestrate` skill yourself, do not delegate it")
    rules = _render_rules(spec, slots, lib)
    files.extend(rules)
    files.append(_render_agents_md(slots, lib, roles, rules, map_flags(spec)))
    files.extend(shared_docs(spec, slots, lib))
    files.sort(key=lambda f: f.path)

    warnings.append("Hermes: write scopes, read-only roles and manual-only commands are instructions, not enforced.")
    return RenderResult(files=files, warnings=warnings, roster=[r for r, _ in roster], estimates=estimate_tokens(files))

"""Claude Code renderer (SPEC section 8). Pure function of (spec, plan, library): deterministic output."""
from __future__ import annotations

from typing import Any

from .. import flow
from ..library import Library, Template, eval_when, load_library, render_body
from ..maptool import map_flags
from ..spec import arch_confirmed, context
from . import RenderedFile, RenderResult
from .common import (
    ITEM_KINDS,
    RULE_FILES,
    build_slots,
    core_sections,
    estimate_tokens,
    front_matter,
    item_body,
    qa_is_merged,
    roster_lines,
    shared_docs,
    suggested_body,
)

TARGET = "claude-code"
SRC_GLOBS: dict[str, list[str]] = {
    "typescript": ["**/*.ts", "**/*.tsx"], "javascript": ["**/*.js", "**/*.jsx"], "python": ["**/*.py"],
    "java": ["**/*.java"], "kotlin": ["**/*.kt"], "csharp": ["**/*.cs"], "go": ["**/*.go"], "rust": ["**/*.rs"],
    "ruby": ["**/*.rb"], "php": ["**/*.php"], "swift": ["**/*.swift"],
}


def suggested_bodies(spec: dict[str, Any], plan: dict[str, Any]) -> dict[str, str]:
    """"<kind key>:<name>" -> proposed instructions, for the editor in the UI."""
    lib = load_library()
    slots = build_slots(spec, plan, lib)
    qa = qa_is_merged(spec)
    return {f"{key}:{it['name']}": suggested_body(kind, it, slots, lib, qa)
            for key, kind in ITEM_KINDS
            for it in plan[key] if it["origin"] != "imported"}


def _apply_agent_flow(it: dict[str, Any], front: dict[str, Any], preloaded: list[str], body: str) -> str:
    """Set `skills` (and the Agent tool) in the frontmatter and return the body with its flow block."""
    uses = it.get("uses")
    skills = preloaded if uses is None else flow.names(uses, "skill")
    if skills:
        front["skills"] = skills
    if uses is None:
        return body
    if flow.names(uses, "agent"):   # calling another agent needs the tool for it
        front["tools"] = ", ".join(dict.fromkeys([*it.get("tools", ["Read", "Grep", "Glob"]), "Agent"]))
    return flow.apply(body, flow.body_refs("agent", uses))


def _render_agent(it: dict[str, Any], template: Template, body: str, active_skills: set[str],
                  lib: Library, slots: dict[str, str]) -> RenderedFile:
    name = it["name"]
    tail, refs, locked = core_sections(template.get("requires", []), lib, slots)
    front: dict[str, Any] = {"name": name, "description": it.get("description") or template.get("description"),
                             "tools": ", ".join(it.get("tools", []))}
    if template.get("model"):
        front["model"] = template.get("model")
    preloaded = [s for s in template.get("skills", []) if s in active_skills]
    body = _apply_agent_flow(it, front, preloaded, body)
    return RenderedFile(f".claude/agents/{name}.md", front_matter(front) + body + tail, "agent", TARGET,
                        templates=[template.ref, *refs], locked=locked, user_owned=bool(it.get("edited")), item=f"agent:{name}")


def _render_skill_or_command(kind: str, it: dict[str, Any], template: Template, body: str) -> RenderedFile:
    name = it["name"]
    front: dict[str, Any] = {"name": name, "description": it.get("description") or template.get("description")}
    if (when := it.get("whenToUse") or template.get("whenToUse")):
        front["when_to_use"] = when
    if kind == "command":
        front["disable-model-invocation"] = True
        if "uses" in it:
            body = flow.apply(body, it["uses"])
    return RenderedFile(f".claude/skills/{name}/SKILL.md", front_matter(front) + body, kind, TARGET,
                        templates=[template.ref], user_owned=bool(it.get("edited")), item=f"{kind}:{name}")


def _render_plan_items(plan: dict[str, Any], slots: dict[str, str], lib: Library, qa_merged: bool) -> list[RenderedFile]:
    active_skills = {s["name"] for s in plan["skills"] + plan["commands"] if s["status"] == "active"}
    files: list[RenderedFile] = []
    for kind_key, kind in ITEM_KINDS:
        for it in plan[kind_key]:
            if it["status"] != "active" or it["origin"] == "imported":
                continue  # imported items already live in the project: user-owned, never re-emitted
            if it["origin"] == "custom":
                files.append(_render_custom(kind, it, lib, slots))
                continue
            template = lib.get(it["template"])
            body = item_body(kind, it, slots, lib, qa_merged)
            if kind == "agent":
                files.append(_render_agent(it, template, body, active_skills, lib, slots))
            else:
                files.append(_render_skill_or_command(kind, it, template, body))
    return files


def _render_architecture_rules(spec: dict[str, Any], slots: dict[str, str], lib: Library) -> list[RenderedFile]:
    """Architecture packs become path-scoped rules, only after the user confirmed the architecture."""
    if not arch_confirmed(spec):
        return []
    ctx = context(spec)
    languages = [lang["name"] for lang in spec["project"]["facts"]["languages"][:2]]
    globs = sorted({g for lang in languages for g in SRC_GLOBS.get(lang, [])}) or ["**/*"]
    files = []
    for template_id, file_name in RULE_FILES.items():
        if not lib.has(template_id):
            continue
        template = lib.get(template_id)
        if eval_when(template.get("when", "always"), ctx):
            files.append(RenderedFile(f".claude/rules/{file_name}.md",
                                      front_matter({"paths": globs}) + render_body(template.body, slots).strip() + "\n",
                                      "rule", TARGET, templates=[template.ref]))
    return files


def _render_claude_md(slots: dict[str, str], lib: Library, flags: dict[str, Any]) -> RenderedFile:
    template = lib.get("doc/claude-md")
    safety = lib.get("core/safety-rules")
    body = render_body(template.body.replace("[[ safety ]]", safety.body.strip()), slots, flags)
    return RenderedFile("CLAUDE.md", body, "context", TARGET, templates=[template.ref, safety.ref], locked=safety.locked_blocks)


def render_claude_code(spec: dict[str, Any], plan: dict[str, Any], lib: Library | None = None) -> RenderResult:
    lib = lib or load_library()
    slots = build_slots(spec, plan, lib)
    roster = roster_lines(plan)
    slots["roster"] = "\n".join(line for _, line in roster) or "(no members)"

    files = _render_plan_items(plan, slots, lib, qa_is_merged(spec))
    files.extend(_render_architecture_rules(spec, slots, lib))
    files.append(_render_claude_md(slots, lib, map_flags(spec)))
    files.extend(shared_docs(spec, slots, lib))
    files.sort(key=lambda f: f.path)

    warnings: list[str] = []
    return RenderResult(files=files, warnings=warnings, roster=[r for r, _ in roster], estimates=estimate_tokens(files))


def _render_custom(kind: str, it: dict[str, Any], lib: Library, slots: dict[str, str]) -> RenderedFile:
    name = it["name"]
    body = item_body(kind, it, slots, lib, False)
    if kind == "agent":
        fm = {"name": name, "description": it["description"], "tools": ", ".join(it.get("tools", ["Read", "Grep", "Glob"]))}
        if it.get("model"):
            fm["model"] = it["model"]
        locked: list[str] = []
        refs: list[str] = []
        body = _apply_agent_flow(it, fm, [], body)
        for rid in ("core/agent-base", "core/report-format", "core/escalation") if it.get("coreRules", True) else ():
            r = lib.get(rid)
            body += "\n" + r.body.strip() + "\n"
            refs.append(r.ref)
            locked.extend(r.locked_blocks)
        return RenderedFile(f".claude/agents/{name}.md", front_matter(fm) + body, "agent", TARGET, origin="custom", templates=refs,
                            locked=locked, user_owned=True, item=f"agent:{name}")
    fm = {"name": name, "description": it["description"], "when_to_use": it["whenToUse"]}
    if kind == "command":
        fm["disable-model-invocation"] = True
        if "uses" in it:
            body = flow.apply(body, it["uses"])
    return RenderedFile(f".claude/skills/{name}/SKILL.md", front_matter(fm) + body, kind, TARGET, origin="custom", user_owned=True,
                        item=f"{kind}:{name}")

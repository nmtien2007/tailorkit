"""Planner: ProjectFacts + Architecture + Team -> ToolkitPlan (SPEC 6.5 and 7).

A role becomes an agent only when it brings an independent view, isolates long output or limits permissions;
otherwise it is a skill or a manual command (cheaper in tokens). Every decision carries a reason.
"""
from __future__ import annotations

import copy
from typing import TYPE_CHECKING, Any

from .library import Library, Template, eval_when, load_library
from .spec import arch_confirmed, context

if TYPE_CHECKING:
    from .imported import ImportedFile

TEST_GLOBS: dict[str, list[str]] = {
    "typescript": ["**/*.spec.ts", "**/*.test.ts", "test/**", "tests/**"],
    "javascript": ["**/*.spec.js", "**/*.test.js", "test/**", "tests/**"],
    "python": ["tests/**", "**/test_*.py", "**/*_test.py"],
    "java": ["src/test/**"], "kotlin": ["src/test/**"], "csharp": ["**/*Tests/**", "**/*.Tests/**"],
    "go": ["**/*_test.go"], "rust": ["tests/**"], "ruby": ["spec/**", "test/**"], "php": ["tests/**"],
}
ORCH_THRESHOLD_ON = 3
ORCH_THRESHOLD_SUGGEST = 2
LARGE_REPO_FILES = 2000
LARGE_REPO_LOC = 50_000
EDITABLE = ("description", "whenToUse", "tools", "writeScope", "body", "uses")
KINDS = ("agents", "skills", "commands")
USER_OWNED_ORIGINS = ("custom", "imported")
STANDARD_COMMANDS = ("command/review", "command/plan-feature", "command/implement", "command/refactor-check",
                     "command/explain-module", "command/test-gap", "command/decide", "command/question", "command/wiki-status")
QA_MERGED_TESTER_DESCRIPTION = (
    "Writes and runs tests, and covers QA acceptance checks. Use when code lacks tests, tests fail "
    "or a feature needs acceptance checks. Edits test files only.")


def team_profile(spec: dict[str, Any]) -> str:
    size = spec["team"]["size"]
    mono = bool(spec["project"]["facts"].get("monorepo"))
    if size >= 10 or mono:
        return "large"
    return "solo" if size <= 2 else "small"


def test_globs(spec: dict[str, Any]) -> list[str]:
    """Where the tester may write: the project's own test layout when the scan found one, else the language's usual one."""
    tests = spec["project"]["facts"].get("tests") or {}
    if tests.get("dirs"):
        return [f"{d}/**" for d in tests["dirs"]] + [f"**/{p}" for p in tests.get("namePatterns", [])]
    langs = [lang["name"] for lang in spec["project"]["facts"]["languages"]]
    return TEST_GLOBS.get(langs[0], ["tests/**", "test/**"]) if langs else ["tests/**"]


def source_scope(spec: dict[str, Any]) -> list[str]:
    mods = spec["project"]["facts"].get("modules") or []
    paths = [m["path"] + "/**" for m in mods] or ["src/**"]
    return paths[:8]


def _item(tpl: Template, kind_default_origin: str = "template", reason: str = "", **over: Any) -> dict[str, Any]:
    item: dict[str, Any] = {"name": tpl.id.split("/", 1)[1], "template": tpl.id, "origin": kind_default_origin,
                            "status": "active", "description": tpl.get("description", ""), "whenToUse": tpl.get("whenToUse", "")}
    if reason:
        item["reason"] = reason[:200]
    if tpl.kind == "agent":
        item["tools"] = list(tpl.get("tools", ["Read", "Grep", "Glob"]))
        item["writeScope"] = []
    if tpl.get("manualOnly") or tpl.kind == "command":
        item["manualOnly"] = True
    item.update(over)
    return {k: v for k, v in item.items() if v not in ("", None)}


class _Roster:
    """The planned agents, skills and commands; only templates whose `when` rule holds are added."""

    def __init__(self, lib: Library, ctx: dict[str, Any]) -> None:
        self.lib = lib
        self.ctx = ctx
        self.agents: list[dict[str, Any]] = []
        self.skills: list[dict[str, Any]] = []
        self.commands: list[dict[str, Any]] = []

    def by_kind(self) -> dict[str, list[dict[str, Any]]]:
        return {"agents": self.agents, "skills": self.skills, "commands": self.commands}

    def all_items(self) -> list[dict[str, Any]]:
        return self.agents + self.skills + self.commands

    def _usable(self, template_id: str) -> Template | None:
        template = self.lib.get(template_id)
        return template if eval_when(template.get("when", "always"), self.ctx) else None

    def add_agent(self, template_id: str, reason: str, **over: Any) -> None:
        if (template := self._usable(template_id)):
            self.agents.append(_item(template, reason=reason, **over))

    def add_skill(self, template_id: str, reason: str) -> None:
        if (template := self._usable(template_id)) and not any(s["template"] == template_id for s in self.skills):
            self.skills.append(_item(template, reason=reason))

    def add_command(self, template_id: str, reason: str) -> None:
        if (template := self._usable(template_id)):
            self.commands.append(_item(template, reason=reason))


def _readiness_notes(spec: dict[str, Any]) -> list[str]:
    """Suggestions about missing inputs (never silently applied)."""
    facts = spec["project"]["facts"]
    arch = spec.get("architecture") or {}
    notes: list[str] = []
    if not arch_confirmed(spec) and any(arch.get(k) for k in ("style", "ddd")):
        notes.append("Architecture detected but not confirmed: architect and architecture rules are not generated until you confirm it.")
    if not facts.get("tests", {}).get("present"):
        notes.append("No tests found: tester is only suggested, not generated.")
    return notes


def _has_qa(spec: dict[str, Any]) -> bool:
    return bool(spec["team"].get("hasQaRole")) or bool(spec["project"]["facts"].get("tests", {}).get("e2e"))


def _is_large_repo(facts: dict[str, Any]) -> bool:
    stats = facts.get("stats", {})
    return stats.get("files", 0) >= LARGE_REPO_FILES or stats.get("loc", 0) >= LARGE_REPO_LOC


def _plan_testing(roster: _Roster, spec: dict[str, Any], profile: str) -> None:
    if not spec["project"]["facts"].get("tests", {}).get("present"):
        return
    skill_id = "skill/write-tests-following-conventions"
    if profile == "solo":
        roster.add_skill(skill_id, "Solo team: tests as skill/command is cheaper than an agent")
        return
    over = {"description": QA_MERGED_TESTER_DESCRIPTION} if _has_qa(spec) and profile == "small" else {}
    roster.add_agent("agent/tester", "Tests detected; team needs an isolated test writer", writeScope=test_globs(spec), **over)
    roster.add_skill(skill_id, "Preloaded by tester")


def _plan_architecture(roster: _Roster, spec: dict[str, Any], profile: str) -> None:
    if not arch_confirmed(spec):
        return
    if profile == "solo":
        roster.add_skill("skill/review-against-architecture", "Solo team: skill instead of agent")
    else:
        roster.add_agent("agent/architect", "Confirmed architecture needs boundary checks")
        roster.add_skill("skill/review-against-architecture", "Preloaded by architect/reviewer")
    roster.add_skill("skill/find-solid-violations", "SOLID is applied")


def _plan_migrations(roster: _Roster, spec: dict[str, Any], profile: str) -> None:
    if not spec["project"]["facts"].get("hasMigrations"):
        return
    if profile == "solo":
        roster.add_skill("skill/migration-guard", "Migrations found; solo team: skill")
    else:
        roster.add_agent("agent/migration-guard", "Migrations found: destructive schema changes need an independent check")


def _plan_exploration(roster: _Roster, spec: dict[str, Any], profile: str) -> None:
    if not (_is_large_repo(spec["project"]["facts"]) or spec["options"].get("codebaseMap") != "none" or profile == "large"):
        return
    if profile == "solo":
        roster.add_skill("skill/map-module", "Large repo, solo team: skill instead of agent")
    else:
        roster.add_agent("agent/explorer", "Large repo or codebase map: keeps long reads out of the main context")
        roster.add_skill("skill/map-module", "Preloaded by explorer")


def _plan_roles(roster: _Roster, spec: dict[str, Any], profile: str) -> None:
    """Decide, per role, whether it is an agent (independent view / isolation) or a cheaper skill."""
    roster.add_agent("agent/reviewer", "Always included: independent read-only view")
    _plan_testing(roster, spec, profile)
    if _has_qa(spec) and profile == "large":
        roster.add_agent("agent/qa", "QA role or e2e tests present on a large team")
    _plan_architecture(roster, spec, profile)
    if profile != "solo":
        roster.add_agent("agent/domain-modeler", "DDD with at least one bounded context")
    _plan_migrations(roster, spec, profile)
    roster.add_agent("agent/wiki", "Always included: records decisions and open questions", writeScope=["docs/ai/wiki/**"])
    _plan_exploration(roster, spec, profile)
    if profile == "large":  # smaller teams use the /refactor-check command instead
        roster.add_agent("agent/refactorer", "Large team: isolated refactor agent", writeScope=source_scope(spec))
    for command_id in STANDARD_COMMANDS:
        roster.add_command(command_id, "Standard manual command")


def _complexity_score(spec: dict[str, Any], agent_count: int) -> int:
    facts = spec["project"]["facts"]
    arch = spec.get("architecture") or {}
    return sum([
        spec["team"]["size"] >= 5,
        bool(facts.get("monorepo")) or len(facts.get("modules") or []) >= 3,
        len(arch.get("boundedContexts") or []) >= 2,
        agent_count >= 6,
        spec["team"].get("autonomy") == "ask-on-risk",
    ])


def _orchestrator_decision(mode: str, score: int, team_size: int, agent_count: int) -> tuple[bool, str]:
    if mode == "on":
        return True, f"Forced on by the user (score {score})"
    if mode == "off":
        return False, f"Forced off by the user (score {score})"
    if score >= ORCH_THRESHOLD_ON:
        return True, f"Complexity score {score} >= {ORCH_THRESHOLD_ON}: orchestrator proposed"
    if score == ORCH_THRESHOLD_SUGGEST:
        return False, f"Score {score}: orchestrator is optional and off by default; turn on if tasks span several agents"
    return False, f"Score {score}: {team_size} people, {agent_count} agents; no orchestrator needed"


def _plan_orchestrator(roster: _Roster, spec: dict[str, Any], notes: list[str]) -> dict[str, Any]:
    agent_count = len(roster.agents)
    score = _complexity_score(spec, agent_count)
    mode = spec["options"].get("orchestrator", "auto")
    enabled, reason = _orchestrator_decision(mode, score, spec["team"]["size"], agent_count)
    if enabled:
        roster.agents.append(_item(roster.lib.get("agent/orchestrator"), reason=reason, writeScope=["docs/ai/plans/**"]))
        roster.skills.append(_item(roster.lib.get("skill/orchestrate"), reason="Runs the orchestrator's plan in the main session"))
    elif score >= ORCH_THRESHOLD_SUGGEST and mode == "auto":
        notes.append(f"Complexity score {score}: consider enabling the orchestrator.")
    return {"enabled": enabled, "score": score, "reason": reason[:200]}


def _apply_previous_choices(roster: _Roster, previous: dict[str, Any]) -> None:
    """Carry over what the user disabled or edited on template items in an earlier plan."""
    previous_template_items = [i for k in KINDS for i in previous.get(k, []) if i.get("origin") == "template"]
    chosen = {i["name"]: i["status"] for i in previous_template_items}
    edits = {i["name"]: i for i in previous_template_items if i.get("edited")}
    for item in roster.all_items():
        if item["name"] in chosen:
            item["status"] = chosen[item["name"]]
        if (edit := edits.get(item["name"])):
            item.update({k: copy.deepcopy(edit[k]) for k in EDITABLE if k in edit}, edited=True)


def _add_imported_items(roster: _Roster, files: list[ImportedFile], notes: list[str]) -> None:
    """Items already in the project. The user's own version wins over a template item with the same name."""
    seen: set[tuple[str, str]] = set()
    for file in files:
        key = f"{file.kind}s"
        if file.target == "hermes":   # Hermes keeps roles and commands as skills: the name decides what it is
            key = next((k for k, items in roster.by_kind().items() if any(i["name"] == file.name for i in items)), key)
            file.kind = key[:-1]
        if (key, file.name) in seen:
            continue
        seen.add((key, file.name))
        items = roster.by_kind()[key]
        replaced = next((i for i in items if i["name"] == file.name), None)
        item: dict[str, Any] = {"name": file.name, "origin": "imported", "status": "active", "description": file.description,
                                "whenToUse": file.when_to_use, "reason": "Uploaded by you" if file.uploaded else "Already in your project"}
        if replaced:
            items.remove(replaced)
            item["template"] = replaced["template"]
            item["reason"] = "Yours, used instead of Tailorkit's item of this name"
        if key == "agents":
            item["tools"] = file.tools
            item["writeScope"] = []
        items.append(item)


def _suggest_only(roster: _Roster, orchestrator: dict[str, Any], mode: str) -> dict[str, Any]:
    """A project with its own setup keeps it as it is: ours are listed switched off, for the user to add."""
    wanted: tuple[str, ...] = ("agent/orchestrator", "skill/orchestrate") if mode == "on" else ()
    for item in roster.all_items():
        if item["template"] in wanted:
            continue
        item["status"] = "disabled"
        item["reason"] = "Suggestion: switch on to add it"
    if mode == "on":
        return orchestrator
    for items in roster.by_kind().values():
        items[:] = [i for i in items if i["template"] not in ("agent/orchestrator", "skill/orchestrate")]
    return {"enabled": False, "score": orchestrator["score"], "reason": "Your project has its own setup: turn on to add Tailorkit's"}


def _apply_imported_choices(roster: _Roster, previous: dict[str, Any]) -> None:
    for key, items in roster.by_kind().items():
        chosen = {i["name"]: i for i in previous.get(key, []) if i.get("origin") == "imported"}
        for item in items:
            if item["origin"] != "imported" or not (choice := chosen.get(item["name"])):
                continue
            item["status"] = choice["status"]
            if choice.get("edited"):
                item.update({k: copy.deepcopy(choice[k]) for k in EDITABLE if k in choice}, edited=True)


def _keep_user_owned_items(roster: _Roster, previous: dict[str, Any], notes: list[str]) -> None:
    """Custom and imported items stay untouched; a name clash with a template item is reported."""
    taken = {i["name"] for i in roster.all_items()}
    on_disk = {(k, i["name"]) for k, items in roster.by_kind().items() for i in items if i["origin"] == "imported"}
    for key, items in roster.by_kind().items():
        for item in previous.get(key, []):
            if item.get("origin") not in USER_OWNED_ORIGINS or (key, item["name"]) in on_disk:
                continue
            if item["name"] in taken:
                notes.append(f"Custom {key[:-1]} '{item['name']}' clashes with a template item: rename one (core/escalation).")
                continue
            items.append(copy.deepcopy(item))


def plan_toolkit(spec: dict[str, Any], lib: Library | None = None,
                 imported: list[ImportedFile] | None = None) -> tuple[dict[str, Any], list[str]]:
    """Return (plan, notes). Notes are suggestions the user decides on (never silently applied)."""
    lib = lib or load_library()
    previous = spec.get("plan") or {}
    notes = _readiness_notes(spec)
    roster = _Roster(lib, context(spec))

    _plan_roles(roster, spec, team_profile(spec))
    orchestrator = _plan_orchestrator(roster, spec, notes)
    if any(not f.uploaded for f in imported or []):   # uploading does not switch our suggestions off
        notes = []   # suggestions about missing inputs do not apply: the project's own setup is the input
        orchestrator = _suggest_only(roster, orchestrator, spec["options"].get("orchestrator", "auto"))
    _apply_previous_choices(roster, previous)
    _add_imported_items(roster, imported or [], notes)
    _apply_imported_choices(roster, previous)
    _keep_user_owned_items(roster, previous, notes)

    plan: dict[str, Any] = {key: sorted(items, key=lambda i: i["name"]) for key, items in roster.by_kind().items()}
    plan["orchestrator"] = orchestrator
    return plan, notes

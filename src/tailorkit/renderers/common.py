"""Helpers shared by every renderer: slot values, item bodies, shared docs and token estimates."""
from __future__ import annotations

import math
from typing import Any

import yaml

from ..library import MISSING_SLOT, Library, eval_when, render_body
from ..planner import team_profile
from ..spec import arch_confirmed, arch_values, context, seed_wiki
from . import RenderedFile

RULE_FILES = {"arch/clean": "clean-architecture", "arch/layered": "layered-architecture",
              "arch/hexagonal": "hexagonal-architecture", "arch/ddd": "ddd", "principles/solid": "solid"}
STACK_BY_LANG = {"typescript": "stack/typescript-node", "javascript": "stack/typescript-node", "python": "stack/python"}
HANDOFF_TOKENS = 330   # typical round: ~100-word brief + ~150-word report
MAX_LISTED_MODULES = 25
STACK_LABELS = {"stack/typescript-node": "TypeScript/JavaScript", "stack/python": "Python"}
MIN_STACK_SHARE = 0.2   # a second language this large gets its conventions too
ITEM_KINDS = (("agents", "agent"), ("skills", "skill"), ("commands", "command"))


def tokens(text: str) -> int:
    return math.ceil(len(text) / 4)


def front_matter(data: dict[str, Any]) -> str:
    return "---\n" + yaml.safe_dump(data, sort_keys=False, allow_unicode=True, width=10_000, default_flow_style=False) + "---\n"


def bullets(items: list[str], empty: str = "") -> str:
    return "\n".join(f"- {i}" for i in items) if items else empty


def slot_value(v: Any) -> str:
    return str(v) if v else MISSING_SLOT


def _answer_values(spec: dict[str, Any]) -> dict[str, Any]:
    return {key: answer.get("value") for key, answer in (spec.get("answers") or {}).items()}


def _stack_lines(languages: list[dict[str, Any]], lib: Library) -> list[str]:
    """Conventions of the main language and of every other large one, labelled when there are several."""
    main = [lang for i, lang in enumerate(languages) if i == 0 or lang["share"] >= MIN_STACK_SHARE]
    stacks = [s for s in dict.fromkeys(STACK_BY_LANG.get(lang["name"]) for lang in main) if s and lib.has(s)]
    return [(f"{STACK_LABELS[s]}: " if len(stacks) > 1 else "") + line[2:].strip()
            for s in stacks for line in lib.get(s).body.strip().splitlines() if line.startswith("- ")]


def _test_layout_lines(tests: dict[str, Any]) -> list[str]:
    folders = ", ".join(f"`{d}/`" for d in tests.get("dirs", []))
    names = ", ".join(f"`{p}`" for p in tests.get("namePatterns", []))
    if folders:
        return [f"Tests live in {folders}" + (f", named {names}." if names else ".")]
    return [f"Test files are named {names}."] if names else []


def _conventions(answers: dict[str, Any], lib: Library, facts: dict[str, Any]) -> str:
    """What was read from the project or answered by the user, then the language defaults, marked as such."""
    own = bullets(_convention_lines(answers, facts.get("tests") or {}))
    defaults = bullets(_stack_lines(facts["languages"], lib))
    if defaults:
        defaults = f"Suggested defaults, not read from your code (edit or remove):\n{defaults}"
    return "\n\n".join(part for part in (own, defaults) if part) or MISSING_SLOT


def _convention_lines(answers: dict[str, Any], tests: dict[str, Any]) -> list[str]:
    lines = _test_layout_lines(tests)
    lines.extend(str(c) for c in (answers.get("quality.conventions") or []))
    if answers.get("process.commit"):
        lines.append(f"Commit messages: {answers['process.commit']}")
    if answers.get("process.auto-commit") == "no":
        lines.append("Never commit on your own.")
    if answers.get("quality.coverage"):
        lines.append(f"Target test coverage: {answers['quality.coverage']}%")
    return lines


def _architecture_lines(spec: dict[str, Any]) -> list[str]:
    if not arch_confirmed(spec):
        return []
    arch = spec.get("architecture") or {}
    lines = []
    for key, label in (("style", "Style"), ("ddd", "DDD"), ("solid", "SOLID")):
        entry = arch.get(key)
        if entry:
            settled = entry.get("source") == "user" or entry.get("confirmed")
            lines.append(f"{label}: {entry['value']}" + ("" if settled else " (unconfirmed)"))
    return lines


def _solid_thresholds(answers: dict[str, Any]) -> str:
    limits = []
    if answers.get("solid.max-function-lines"):
        limits.append(f"functions <= {answers['solid.max-function-lines']} lines")
    if answers.get("solid.max-ctor-deps"):
        limits.append(f"constructor dependencies <= {answers['solid.max-ctor-deps']}")
    return "; ".join(limits) or "none set"


def _pattern_lines(patterns: dict[str, Any]) -> str:
    lines = []
    if patterns.get("allowed"):
        lines.append("Allowed: " + ", ".join(patterns["allowed"]))
    if patterns.get("forbidden"):
        lines.append("Forbidden: " + ", ".join(patterns["forbidden"]))
    return "\n".join(lines) or "None declared."


def _language_summary(languages: list[dict[str, Any]]) -> str:
    return ", ".join(f"{lang['name']} ({round(lang['share'] * 100)}%)" for lang in languages if round(lang["share"] * 100) > 0) or "unknown"


def _path_bullets(entries: list[dict[str, Any]], empty: str) -> str:
    return bullets([f"`{e['path']}` ({e['name']})" for e in entries], empty)


def _arch_rules_note(spec: dict[str, Any], lib: Library) -> str:
    """Mention `.claude/rules/` only when at least one rule file is actually generated."""
    ctx = context(spec)
    has_rules = arch_confirmed(spec) and any(
        lib.has(tid) and eval_when(lib.get(tid).get("when", "always"), ctx) for tid in RULE_FILES)
    return " and architecture rules in `.claude/rules/`" if has_rules else ""


def build_slots(spec: dict[str, Any], plan: dict[str, Any], lib: Library) -> dict[str, str]:
    facts = spec["project"]["facts"]
    arch_data = arch_values(spec)
    answers = _answer_values(spec)
    commands = facts.get("commands") or {}
    languages = facts["languages"]
    return {
        "project_name": spec["project"].get("name") or "this project",
        "languages": _language_summary(languages),
        "frameworks": ", ".join(facts.get("frameworks") or []) or "none detected",
        "build_command": slot_value(commands.get("build")), "test_command": slot_value(commands.get("test")),
        "lint_command": slot_value(commands.get("lint")), "run_command": slot_value(commands.get("run")),
        "conventions": _conventions(answers, lib, facts),
        "forbidden_paths": bullets([f"`{p}`" for p in arch_data["forbiddenPaths"]], "None declared."),
        "modules_list": _path_bullets((facts.get("modules") or [])[:MAX_LISTED_MODULES], "None detected."),
        "bounded_contexts": _path_bullets(arch_data["boundedContexts"], "None declared."),
        "architecture_summary": bullets(_architecture_lines(spec), "Not declared."),
        "solid_thresholds": _solid_thresholds(answers),
        "patterns": _pattern_lines(arch_data["patterns"]),
        "migration_paths": "migration directories of the project (see `docs/ai/architecture.md`)",
        "qa_mode": "",
        "arch_rules": _arch_rules_note(spec, lib),
    }


def scope_text(scope: list[str]) -> str:
    return ", ".join(f"`{s}`" for s in scope) if scope else "none (read-only)"


def _roster_scope(it: dict[str, Any]) -> str:
    # an agent of the user's own may write without having declared where (no tools listed means every tool)
    tools = set(it.get("tools", []))
    if it["origin"] == "imported" and not it.get("writeScope") and (not tools or tools & {"Write", "Edit"}):
        return "not declared"
    return scope_text(it.get("writeScope", []))


def roster_lines(plan: dict[str, Any]) -> list[tuple[str, str]]:
    rows: list[tuple[str, str]] = []
    for kind_key, kind in ITEM_KINDS:
        for it in plan[kind_key]:
            if it["status"] != "active" or it["name"] in ("orchestrator", "orchestrate"):
                continue
            when = " ".join((it.get("whenToUse") or it.get("description") or "").split())[:100]
            writes = _roster_scope(it) if kind == "agent" else "n/a"
            returns = "STATUS+FINDINGS" if it.get("coreRules", True) else "free text"
            rows.append((f"{kind}:{it['name']}", f"{kind}:{it['name']} | when: {when} | writes: {writes} | returns: {returns}"))
    return sorted(rows)


LIVE_SLOTS = ("roster", "write_scope")   # stay up to date even inside text the user edited


def suggested_body(kind: str, it: dict[str, Any], slots: dict[str, str], lib: Library, qa_merged: bool) -> str:
    """The instructions Tailorkit proposes for an item, with LIVE_SLOTS left as placeholders."""
    if it["origin"] == "custom":
        use = f"{it['description']}\nUse when: {it['whenToUse']}\n"
        return f"## Purpose\n{use}\nWrite scope: {{{{write_scope}}}}\n" if kind == "agent" else f"# {it['name']}\n{use}"
    local = dict(slots, **{s: f"{{{{{s}}}}}" for s in LIVE_SLOTS})
    if it["name"] == "tester" and qa_merged:
        local["qa_mode"] = "\nAlso run acceptance / e2e checks against the feature requirements and report each criterion pass/fail.\n"
    return render_body(lib.get(it["template"]).body, local).strip() + "\n"


def item_body(kind: str, it: dict[str, Any], slots: dict[str, str], lib: Library, qa_merged: bool) -> str:
    """User's text if edited, else the suggestion. User text is never run through Jinja."""
    text = (it.get("body") or suggested_body(kind, it, slots, lib, qa_merged)).strip() + "\n"
    for name, value in (("roster", slots["roster"]), ("write_scope", scope_text(it.get("writeScope", [])))):
        text = text.replace(f"{{{{{name}}}}}", value)
    return text


def qa_is_merged(spec: dict[str, Any]) -> bool:
    facts = spec["project"]["facts"]
    return team_profile(spec) == "small" and (bool(spec["team"].get("hasQaRole")) or bool(facts.get("tests", {}).get("e2e")))


def shared_docs(spec: dict[str, Any], slots: dict[str, str], lib: Library) -> list[RenderedFile]:
    """docs/ai/**: identical for every target."""
    files: list[RenderedFile] = []
    at = lib.get("doc/architecture")
    files.append(RenderedFile("docs/ai/architecture.md", render_body(at.body, slots), "doc", "shared", templates=[at.ref]))
    wiki = spec.get("wiki") or seed_wiki(spec)
    dec = [f"{d['id']} | {d.get('date', '')} | {d['text']} | {d.get('why', '')} | {d['status']}" for d in wiki.get("decisions", [])]
    qs = [f"{q['id']} | {q.get('date', '')} | {q['text']} | user | {q['status']}" for q in wiki.get("openQuestions", [])]
    open_q = [q for q in wiki.get("openQuestions", []) if q["status"] == "open"]
    wslots = {"decisions": "\n".join(dec), "questions": "\n".join(qs), "decision_count": str(len(dec)),
              "open_count": str(len(open_q)), "open_list": bullets([f"{q['id']}: {q['text']}" for q in open_q], "None.")}
    for tid, path in (("doc/wiki-index", "index.md"), ("doc/wiki-decisions", "decisions.md"), ("doc/wiki-questions", "open-questions.md")):
        wt = lib.get(tid)
        files.append(RenderedFile(f"docs/ai/wiki/{path}", render_body(wt.body, {**slots, **wslots}).replace(MISSING_SLOT, "None yet."),
                                  "wiki", "shared", templates=[wt.ref], user_owned=True))
    return files


def estimate_tokens(files: list[RenderedFile]) -> dict[str, Any]:
    per_file = {f.path: tokens(f.content) for f in files}
    frontmatter = (f.content.split("---\n")[1] for f in files if f.kind == "agent")
    return {"files": per_file, "total": sum(per_file.values()),
            "agent_descriptions": sum(tokens(fm) for fm in frontmatter), "handoff_round": HANDOFF_TOKENS}


def core_sections(required_ids: list[str], lib: Library, slots: dict[str, str]) -> tuple[str, list[str], list[str]]:
    """Required core templates rendered after a role body: (text, template refs, locked blocks)."""
    text, refs, locked = "", [], []
    for required_id in required_ids:
        required = lib.get(required_id)
        text += "\n" + render_body(required.body, slots).strip() + "\n"
        refs.append(required.ref)
        locked.extend(required.locked_blocks)
    return text, refs, locked

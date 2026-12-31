"""The flow the user drew: each plan item may list, in order, the agents and skills it `uses`.

The files stay the source of truth, so every link is written into them: an agent's skills into its `skills:`
frontmatter, everything else into a marked "Flow" block in the body. An item without `uses` is left as it is.
"""
from __future__ import annotations

import copy
import re
from typing import Any

FLOW_START = "<!-- tailorkit:flow:start -->"
FLOW_END = "<!-- tailorkit:flow:end -->"
_BLOCK_RE = re.compile(rf"\n*{re.escape(FLOW_START)}.*?{re.escape(FLOW_END)}[ \t]*\n?", re.S)
# what each kind of item may use; a command is started by the user only, so nothing can use one
ALLOWED = {"agents": ("agent", "skill"), "commands": ("agent", "skill"), "skills": ()}


def split_ref(ref: str) -> tuple[str, str]:
    kind, _, name = ref.partition(":")
    return kind, name


def active_refs(plan: dict[str, Any]) -> set[str]:
    return {f"{key[:-1]}:{i['name']}" for key in ("agents", "skills") for i in plan[key] if i["status"] == "active"}


def usable(plan: dict[str, Any], key: str, item: dict[str, Any]) -> list[str]:
    """The links of an item that can be written: an active target of an allowed kind, not the item itself."""
    known = active_refs(plan)
    own = f"{key[:-1]}:{item['name']}"
    return [r for r in item.get("uses", []) if r in known and r != own and split_ref(r)[0] in ALLOWED[key]]


def resolve(plan: dict[str, Any]) -> dict[str, Any]:
    """A copy of the plan for the renderers, without links that cannot be written."""
    resolved = copy.deepcopy(plan)
    for key in ALLOWED:
        for item in resolved[key]:
            if "uses" in item:
                item["uses"] = usable(plan, key, item)
    return resolved


def names(uses: list[str], kind: str) -> list[str]:
    return [name for k, name in map(split_ref, uses) if k == kind]


def body_refs(kind: str, uses: list[str]) -> list[str]:
    """What goes in the body: an agent's skills are preloaded through its frontmatter instead."""
    return [r for r in uses if kind != "agent" or split_ref(r)[0] == "agent"]


def close_off(content: str, agents: list[str], rules: list[str]) -> str:
    """For an item whose links to agents were all removed: its text may still name one, so say not to call it.

    `content` is a whole file; it is returned as it is when its instructions name none of `agents`.
    The locked `rules` are not instructions to delegate, so names in them do not count."""
    text = content.split("\n---\n", 1)[-1] if content.startswith("---\n") else content
    for rule in rules:
        text = text.replace(rule.strip(), "")
    if FLOW_START in text or not any(re.search(rf"(?<![\w/-]){re.escape(a)}(?![\w/-])", text) for a in agents):
        return content
    block = "\n".join([FLOW_START, "## Flow",
                       "Call no other agent, even where this file names one: do that step yourself.", FLOW_END])
    return f"{content.rstrip()}\n\n{block}\n"


def apply(body: str, refs: list[str], target: str = "claude-code") -> str:
    """`body` with its flow block replaced by one listing `refs` (no block when there are none)."""
    text = _BLOCK_RE.sub("\n", body)
    if not refs:
        return text.rstrip("\n") + "\n" if text != body else body
    steps = []
    for number, (kind, name) in enumerate(map(split_ref, refs), 1):
        step = f"Use the `{name}` agent" if kind == "agent" else f"Follow the `{name}` skill"
        if target == "hermes":
            step += f" (`.agents/skills/{name}/SKILL.md`)"
        steps.append(f"{number}. {step}.")
    block = "\n".join([FLOW_START, "## Flow",
                       "Use these in this order. This list replaces any other delegation named in this file.",
                       *steps, FLOW_END])
    return f"{text.rstrip()}\n\n{block}\n"

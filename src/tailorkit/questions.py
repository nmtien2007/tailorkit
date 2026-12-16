"""Adaptive question engine (SPEC section 6): bank + conditions + evidence."""
from __future__ import annotations

import copy
from typing import Any

from .library import eval_when, load_library
from .spec import context, sourced, check_spec


def _detected(spec: dict[str, Any], dotted: str) -> dict[str, Any] | None:
    cur: Any = spec
    for part in dotted.split("."):
        cur = cur.get(part) if isinstance(cur, dict) else None
    return cur if isinstance(cur, dict) and "value" in cur else None


def build_questions(spec: dict[str, Any]) -> list[dict[str, Any]]:
    """Questions to show. mode: confirm (evidence is strong), ask (full question), hidden (when=false)."""
    ctx = context(spec)
    out: list[dict[str, Any]] = []
    for q in load_library().questions():
        item = {k: q[k] for k in ("id", "group", "ask", "type") if k in q}
        item["options"] = q.get("options")
        item["default"] = q.get("default")
        item["affects"] = q.get("affects", [])
        item["answered"] = q["id"] in (spec.get("answers") or {}) or (
            q["id"].startswith("arch.") and is_confirmed_arch(spec, q["id"]))
        item["mode"] = "ask" if eval_when(q.get("when", "always"), ctx) else "hidden"
        det = q.get("detect")
        if det and item["mode"] != "hidden":
            found = _detected(spec, det["from"])
            if found and found.get("source") == "detected" and found.get("confidence", 0) >= det.get("min_confidence", 0.6):
                item.update(mode="confirm", suggested=found["value"], confidence=found.get("confidence"),
                            evidence=found.get("evidence", []))
                item["ask"] = f"I see '{found['value']}' in this project. Correct?"
        out.append(item)
    return out


def is_confirmed_arch(spec: dict[str, Any], qid: str) -> bool:
    s = ((spec.get("architecture") or {}).get(qid.split(".", 1)[1]))
    return bool(s) and (s.get("source") == "user" or s.get("confirmed") is True)


def apply_answers(spec: dict[str, Any], answers: dict[str, Any]) -> dict[str, Any]:
    """Return a new spec with user answers applied (source=user, confirmed)."""
    new = copy.deepcopy(spec)
    arch = new.setdefault("architecture", {})
    by_id = {q["id"]: q for q in load_library().questions()}
    for qid, value in answers.items():
        if qid not in by_id:
            raise ValueError(f"unknown question id: {qid}")
        opts = by_id[qid].get("options")
        if opts and str(value) not in [str(o) for o in opts]:
            raise ValueError(f"{qid}: '{value}' is not one of {opts}")
        if qid in ("arch.style", "arch.ddd", "arch.solid"):
            arch[qid.split(".", 1)[1]] = sourced(value, "user", True)
        elif qid == "structure.legacy":
            arch["forbiddenPaths"] = list(value)
            new.setdefault("answers", {})[qid] = sourced(list(value))
        elif qid in ("patterns.allowed", "patterns.forbidden"):
            arch.setdefault("patterns", {})[qid.split(".", 1)[1]] = list(value)
            new.setdefault("answers", {})[qid] = sourced(list(value))
        else:
            new.setdefault("answers", {})[qid] = sourced(value)
    if not arch:
        new.pop("architecture")
    check_spec(new)
    return new

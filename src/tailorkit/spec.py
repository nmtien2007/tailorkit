"""ToolkitSpec construction, context derivation and wiki seeding (SPEC section 5)."""
from __future__ import annotations

import copy
from datetime import date
from typing import Any

from . import SCHEMA_VERSION
from .scanner import ScanResult
from .schemas import SPEC_SCHEMA, load_schema, validation_errors

ARCH_DEFAULTS = {"style": "none", "ddd": "none", "solid": "encouraged"}


class SpecError(ValueError):
    pass


def sourced(value: Any, source: str = "user", confirmed: bool | None = None, **extra: Any) -> dict[str, Any]:
    d: dict[str, Any] = {"value": value, "source": source}
    if source == "detected":
        d["confidence"] = extra.pop("confidence", 0.5)
    if confirmed is not None:
        d["confirmed"] = confirmed
    d.update(extra)
    return d


def build_spec(
    scan: ScanResult,
    project_path: str,
    *,
    name: str | None = None,
    team: dict[str, Any] | None = None,
    targets: list[str] | None = None,
    options: dict[str, Any] | None = None,
    confirm_detected: bool = False,
) -> dict[str, Any]:
    arch = copy.deepcopy(scan.architecture)
    if confirm_detected:
        for key in ("style", "ddd"):
            if key in arch:
                arch[key]["confirmed"] = True
    spec: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "project": {"path": project_path, "name": name or project_path.rstrip("/\\").replace("\\", "/").split("/")[-1][:100],
                    "facts": copy.deepcopy(scan.facts)},
        "team": team or {"size": 3, "review": "optional", "autonomy": "ask-before-write"},
        "targets": targets or _own_targets(scan.ai_config),
        "options": {"orchestrator": "auto", "codebaseMap": "none", **(options or {})},
    }
    if arch:
        spec["architecture"] = arch
    if scan.ai_config:
        spec["existingToolkit"] = copy.deepcopy(scan.ai_config)
    check_spec(spec)
    return spec


def _own_targets(ai_config: list[dict[str, Any]]) -> list[str]:
    """The tools whose agents, skills or commands the project already has; Claude Code when it has none."""
    found = {i["target"] for i in ai_config if i["kind"] in ("agent", "skill", "command")}
    return sorted(found & {"claude-code", "hermes"}) or ["claude-code"]


def check_spec(spec: dict[str, Any]) -> None:
    errs = validation_errors(load_schema(SPEC_SCHEMA), spec)
    if errs:
        raise SpecError("invalid ToolkitSpec: " + "; ".join(errs[:5]))


def arch_values(spec: dict[str, Any]) -> dict[str, Any]:
    """Flattened architecture values with defaults; used by `when` expressions."""
    a = spec.get("architecture") or {}
    out: dict[str, Any] = {k: (a.get(k) or {}).get("value", d) for k, d in ARCH_DEFAULTS.items()}
    out["boundedContexts"] = a.get("boundedContexts") or []
    out["forbiddenPaths"] = a.get("forbiddenPaths") or []
    out["patterns"] = a.get("patterns") or {}
    return out


def context(spec: dict[str, Any]) -> dict[str, Any]:
    answers = {k: v.get("value") for k, v in (spec.get("answers") or {}).items()}
    return {"facts": spec["project"]["facts"], "arch": arch_values(spec), "team": spec["team"],
            "answers": answers, "options": spec["options"]}


def is_confirmed(sourced_value: dict[str, Any] | None) -> bool:
    return bool(sourced_value) and (sourced_value.get("source") == "user" or sourced_value.get("confirmed") is True)


def seed_wiki(spec: dict[str, Any], today: date | None = None) -> dict[str, list[dict[str, Any]]]:
    """Initial decisions from confirmed answers; unconfirmed/uncertain values become open questions (SPEC 3.7)."""
    day = (today or date.today()).isoformat()
    decisions: list[dict[str, Any]] = []
    questions: list[dict[str, Any]] = []
    arch = spec.get("architecture") or {}
    labels = {"style": "Architecture style", "ddd": "DDD level", "solid": "SOLID strictness"}
    for key, label in labels.items():
        s = arch.get(key)
        if not s:
            continue
        if is_confirmed(s):
            decisions.append({"id": f"D-{len(decisions) + 1:03d}", "text": f"{label}: {s['value']}",
                              "why": "Confirmed by the user in the Tailorkit wizard", "date": day, "status": "active"})
        elif s.get("source") == "detected":
            questions.append({"id": f"Q-{len(questions) + 1:03d}",
                              "text": f"{label} detected as '{s['value']}' (confidence {s.get('confidence', 0):.2f}): confirm?",
                              "date": day, "status": "open"})
    for qid, s in sorted((spec.get("answers") or {}).items()):
        if s.get("source") == "user" and s.get("value") not in (None, "", []):
            decisions.append({"id": f"D-{len(decisions) + 1:03d}", "text": f"{qid}: {s['value']}"[:300],
                              "why": "Answered by the user in the wizard", "date": day, "status": "active"})
    return {"decisions": decisions, "openQuestions": questions}


def arch_confirmed(spec: dict[str, Any]) -> bool:
    """True when the user confirmed an architecture style or DDD level (gate for architect + arch rules)."""
    a = spec.get("architecture") or {}
    return any(is_confirmed(a.get(k)) and a[k]["value"] != "none" for k in ("style", "ddd"))

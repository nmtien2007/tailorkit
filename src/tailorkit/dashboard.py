"""/api/dashboard: what the home page shows about all kept projects. Reads only."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any

from fastapi import APIRouter

from . import __version__, preferences, projects, store
from .benchmark import BenchError
from .benchmark import run as runs
from .planner import plan_toolkit
from .questions import apply_answers

router = APIRouter(prefix="/api")

PAGE_SIZE = 6

BROKEN = (BenchError, OSError, ValueError, KeyError, TypeError)


def _agents(state: dict[str, Any]) -> int:
    """How many agents the saved draft has: the suggestion (or the project's own) plus the user's changes."""
    spec = apply_answers(state["spec"], state.get("answers") or {})
    own = [i for i in spec.get("existingToolkit", []) if i["kind"] in ("agent", "skill", "command")]
    if own:
        names = {i["name"] for i in own if i["kind"] == "agent"}
    else:
        names = {i["name"] for i in plan_toolkit(spec)[0]["agents"] if i["status"] == "active"}
    changes = state.get("overrides") or {}
    for item in [*changes.get("disabled", {}).get("agents", []), *changes.get("custom", {}).get("agents", [])]:
        (names.add if item["status"] == "active" else names.discard)(item["name"])
    names |= {u["name"] for u in changes.get("uploads", []) if u["kind"] == "agent"}
    return len(names)


def _unnamed(value: Any) -> Any:
    """`value` without the project's name: renaming is not work a version has to keep."""
    if isinstance(value, dict) and isinstance(value.get("project"), dict):
        return {**value, "project": {**value["project"], "name": None}}
    return value


def _unsaved(project_id: str, state: dict[str, Any], latest: int | None) -> bool:
    """Whether the draft holds work that no version keeps. Without versions: anything changed since the scan."""
    kept = store.read_version_state(project_id, latest) if latest else None
    if kept is None:
        kept = {"spec": state.get("scanned"), "answers": {}, "overrides": None}
    return any(_unnamed(state.get(k)) != _unnamed(kept.get(k)) for k in ("spec", "answers", "overrides"))


def _saving(summary: dict[str, Any]) -> float | None:
    """Change in tokens per question against Claude native, in percent (negative: fewer)."""
    split = summary.get("splits", {}).get("all", {})
    native, kit = split.get("native"), split.get("tailorkit")
    if not native or not kit or not native["tokens"]:
        return None
    return (kit["tokens"] - native["tokens"]) / native["tokens"] * 100


def _runs(path: str) -> list[dict[str, Any]]:
    found = []
    try:
        ids = runs.run_ids(path)
    except OSError:
        return found
    for run_id in ids:
        try:
            record, _ = runs.load_run(path, run_id)
            summary = record.get("summary") or {}
            found.append({
                "id": run_id, "startedAt": record["started_at"], "status": record["status"],
                "dryRun": record["kind"] == "dry_run", "repeats": record["config"]["repeats"],
                "model": record["config"]["model"], "verdict": summary.get("verdict"), "saving": _saving(summary),
                "spent": record.get("cost_spent", 0), "hash": record.get("config_snapshot_hash")})
        except BROKEN:   # one unreadable run must not take the page down
            continue
    return found


def _overview(row: store.Project, latest: int | None, versions: dict[str, int]
              ) -> tuple[dict[str, Any], dict[str, Any] | None, list[dict[str, Any]]]:
    """What is needed of every project, for the search, the totals and the drafts: a few small files, no scan.
    (card so far, saved state, benchmark runs)."""
    card = {"id": row.id, "name": row.name, "path": row.path, "updatedAt": row.updated_at, "latestVersion": latest,
            "files": None, "language": None, "framework": None, "agents": None, "unsaved": False, "saving": None}
    state = None
    try:
        state = store.read_state(row.id)
        facts = state["spec"]["project"]["facts"]
        card["files"] = facts.get("stats", {}).get("files")
        card["language"] = next((lang["name"] for lang in facts.get("languages", [])), None)
        card["framework"] = next(iter(facts.get("frameworks") or []), None)
        card["unsaved"] = _unsaved(row.id, state, latest)
    except BROKEN:
        pass
    history = _runs(row.path)
    for run in history:
        run.update(projectId=row.id, project=row.name, version=versions.get(run.pop("hash")))
    card["saving"] = next((r["saving"] for r in reversed(history) if not r["dryRun"] and r["saving"] is not None), None)
    return card, state, history


def _complete(row: store.Project, card: dict[str, Any], state: dict[str, Any] | None) -> dict[str, Any]:
    """The costly part, only for the projects on the page shown: the folder's status and the agent count."""
    agents = None
    try:
        agents = _agents(state) if state else None
    except BROKEN:
        pass
    return {**card, **projects._summary(row), "agents": agents}


def _matches(card: dict[str, Any], needle: str) -> bool:
    return any(needle in str(card[k] or "").lower() for k in ("name", "path", "language", "framework"))


def _this_month(stamp: str) -> bool:
    then, now = datetime.fromisoformat(stamp).astimezone(), datetime.now().astimezone()
    return (then.year, then.month) == (now.year, now.month)


def _today(stamp: str) -> bool:
    return datetime.fromisoformat(stamp).astimezone().date() == datetime.now().astimezone().date()


@router.get("/dashboard")
def dashboard(page: int = 1, q: str = ""):
    rows = store.list_projects()
    saved = store.all_versions()
    # which version a benchmarked toolkit was: the same files give the same hash
    hashes: dict[str, dict[str, int]] = {}
    for v in sorted(saved, key=lambda v: v.number):
        if v.toolkit_hash:
            hashes.setdefault(v.project_id, {})[v.toolkit_hash] = v.number
    with ThreadPoolExecutor(projects.STATUS_WORKERS) as pool:
        found = list(pool.map(lambda pair: _overview(*pair, hashes.get(pair[0].id, {})), rows))
        needle = q.strip().lower()
        matched = [(row, card, state) for (row, _), (card, state, _) in zip(rows, found, strict=True) if _matches(card, needle)]
        pages = max(1, -(-len(matched) // PAGE_SIZE))
        page = min(max(page, 1), pages)   # a page that no longer exists, after a delete, gives the last one
        shown = list(pool.map(lambda m: _complete(*m), matched[(page - 1) * PAGE_SIZE:page * PAGE_SIZE]))
    history = sorted((run for _, _, project_runs in found for run in project_runs), key=lambda r: r["startedAt"], reverse=True)
    savings = [r["saving"] for r in history if not r["dryRun"] and r["saving"] is not None]
    return {
        "projects": shown, "page": page, "pages": pages, "total": len(rows), "runs": history,
        "latestId": rows[0][0].id if rows else None,
        "drafts": [{k: card[k] for k in ("id", "name", "path", "language", "framework", "updatedAt")}
                   for card, _, _ in found if card["unsaved"]],
        "totals": {"versions": len(saved), "savedToday": sum(_today(v.created_at) for v in saved),
                   "saving": sum(savings) / len(savings) if savings else None,
                   "spent": sum(r["spent"] for r in history), "runs": len(history),
                   "spentThisMonth": sum(r["spent"] for r in history if _this_month(r["startedAt"])),
                   "monthlyBudget": preferences.current().monthlyBudget},
        "dataDir": str(store.home()), "version": __version__,
    }

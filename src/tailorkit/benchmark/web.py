"""HTTP endpoints for the Benchmark page. One run at a time, in a background thread."""
from __future__ import annotations

import tempfile
import threading
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body

from ..bundle import build_toolkit
from ..extensions import PRIVATE_KINDS, SCRIPT_DIRS
from ..spec import check_spec
from . import BenchError, report, sandbox
from . import qaset as qasets
from . import run as runs
from .claude import ClaudeRunner

router = APIRouter(prefix="/api/bench")


class Job:
    """The run in progress (or the last one since the server started)."""

    def __init__(self, project: str = "", total: int = 0):
        self.project, self.total = project, total
        self.done, self.spent, self.running = 0, 0.0, bool(project)
        self.error: str | None = None
        self.run_id: int | None = None
        self.stop = threading.Event()

    def status(self) -> dict[str, Any]:
        return {"project": self.project, "total": self.total, "done": self.done, "spent": self.spent,
                "running": self.running, "error": self.error, "runId": self.run_id, "stopping": self.stop.is_set()}


_job = Job()
_job_lock = threading.Lock()


def _project(body: dict[str, Any]) -> tuple[str, str]:
    path = body.get("path")
    if not isinstance(path, str) or not Path(path).is_dir():
        raise BenchError("choose a project folder")
    return str(Path(path).resolve()), str(body.get("set") or "default")


def _history(project: str) -> list[dict[str, Any]]:
    entries = []
    for run_id in reversed(runs.run_ids(project)):
        record, _ = runs.load_run(project, run_id)
        test = (record.get("summary") or {}).get("splits", {}).get("test", {}).get("tailorkit")
        entries.append({"id": run_id, "kind": record["kind"], "status": record["status"], "startedAt": record["started_at"],
                        "setVersion": record["set_version"], "toolkit": record.get("toolkit_source", "installed"),
                            "toolkitHash": record.get("config_snapshot_hash"),
                        "commit": record["project"]["commit"],
                        "testAccuracy": test["accuracy"] if test else None, "spent": record.get("cost_spent", 0),
                        "estimatedFullCost": record.get("estimated_full_cost")})
    return entries


def _state(project: str, set_id: str) -> dict[str, Any]:
    return {"set": qasets.load(project, set_id, create=True), "history": _history(project)}


def _preview_toolkit(project: str, spec: Any) -> dict[str, str]:
    """The files the wizard's Preview shows for this spec (path -> content). Nothing is installed."""
    check_spec(spec)
    if str(Path(spec["project"]["path"]).resolve()) != project:
        raise BenchError("the Preview belongs to another project")
    built = build_toolkit(spec)
    if built.blocked:
        codes = sorted({i.code for i in built.issues if i.level == "error"})
        raise BenchError(f"fix the errors shown in Preview first: {', '.join(codes)}")
    # hooks would run during the benchmark, so they and the MCP configuration stay out
    return {f.path: f.content for f in built.result.files
            if f.changed and f.kind not in PRIVATE_KINDS and not f.path.startswith(SCRIPT_DIRS)}


@router.post("/toolkits")
def toolkits(body: dict[str, Any] = Body(...)):
    """What can be benchmarked: the wizard's Preview and the toolkit installed in the project."""
    project, _ = _project(body)
    root, errors = Path(project), (BenchError, OSError, KeyError, ValueError)
    preview: dict[str, Any] = {"files": 0, "error": None, "clashes": [], "hash": None}
    installed: dict[str, Any] = {"files": 0, "error": None}
    try:
        old = sandbox.installed_files(root)
        installed["files"] = len(old)
    except errors as exc:
        old, installed["error"] = [], str(exc)
    if body.get("spec") is not None:
        try:
            files = _preview_toolkit(project, body["spec"])
            preview.update(files=len(files), hash=sandbox.hash_toolkit(sandbox.content_shas(files)),
                           clashes=sorted(p for p in files if (root / p).is_file() and p not in old))
        except errors as exc:
            preview["error"] = str(exc)
    return {"preview": preview, "installed": installed}


@router.post("/state")
def state(body: dict[str, Any] = Body(...)):
    return _state(*_project(body))


@router.post("/save")
def save(body: dict[str, Any] = Body(...)):
    project, set_id = _project(body)
    data = qasets.load(project, set_id, create=True)
    if body.get("version") != data["version"]:
        raise BenchError("the question set changed on disk: reload the page")
    data["questions"] = body["questions"]
    qasets.save(project, data)
    return _state(project, set_id)


@router.post("/import")
def import_questions(body: dict[str, Any] = Body(...)):
    project, set_id = _project(body)
    data = qasets.load(project, set_id, create=True)
    suffix = ".json" if str(body.get("filename", "")).lower().endswith(".json") else ".csv"
    with tempfile.TemporaryDirectory() as folder:
        file = Path(folder) / f"import{suffix}"
        file.write_text(str(body.get("content", "")), "utf-8")
        _, errors = qasets.import_file(data, file)
    if errors:
        raise BenchError("Nothing imported. " + "; ".join(errors[:10]))
    qasets.save(project, data)
    return _state(project, set_id)


@router.post("/export")
def export_questions(body: dict[str, Any] = Body(...)):
    project, set_id = _project(body)
    with tempfile.TemporaryDirectory() as folder:
        file = Path(folder) / ("set.json" if body.get("format") == "json" else "set.csv")
        qasets.export_file(qasets.load(project, set_id), file)
        return {"content": file.read_text("utf-8")}


def _config(set_id: str, raw: dict[str, Any]) -> runs.RunConfig:
    defaults = runs.RunConfig()
    threshold = float(raw.get("threshold", defaults.threshold * 100)) / 100
    repeats = int(raw.get("repeats", defaults.repeats))
    if not 0 <= threshold <= 1 or repeats not in (1, 3, 5):
        raise BenchError("threshold must be 0-100 and repeats 1, 3 or 5")
    return runs.RunConfig(
        set_id=set_id, repeats=repeats, threshold=threshold, dry_run=raw.get("dryRun") is True,
        model=str(raw.get("model") or defaults.model), judge_model=str(raw.get("judgeModel") or defaults.judge_model),
        concurrency=min(8, int(raw.get("concurrency", defaults.concurrency))),
        cost_cap=float(raw.get("costCap", defaults.cost_cap)),
        exclude=tuple(map(str, raw.get("exclude") or ())), allow=tuple(map(str, raw.get("allow") or ())))


def _work(job: Job, project: str, config: runs.RunConfig, runner: ClaudeRunner,
          toolkit: dict[str, str] | None) -> None:
    def progress(_row: dict[str, Any], spent: float) -> None:
        job.done += 1
        job.spent = spent

    try:
        record = runs.run_benchmark(project, config, runner, progress, job.stop, toolkit)
        job.run_id, job.spent = record["id"], record["cost_spent"]
        text = report.render(*runs.load_run(project, record["id"]))
        (runs.runs_dir(project) / str(record["id"]) / "report.md").write_text(text, "utf-8")
    except Exception as exc:   # shown in the UI; a thread has no other place to report to
        job.error = str(exc) or type(exc).__name__
    finally:
        job.running = False


@router.post("/run")
def start(body: dict[str, Any] = Body(...)):
    global _job
    project, set_id = _project(body)
    raw = body.get("config") or {}
    config = _config(set_id, raw)
    toolkit = None
    if body.get("source") == "preview":
        toolkit = _preview_toolkit(project, body.get("spec"))
    else:
        sandbox.toolkit_files(Path(project))   # fail now, not inside the thread
    data = qasets.load(project, set_id)
    qasets.save(project, data)   # a hand-written set has no splits yet; the count below needs them
    questions = data["questions"]
    if config.dry_run:
        total = 2 * min(runs.DRY_RUN_QUESTIONS, sum(q["split"] == "train" for q in questions))
    else:
        total = 2 * config.repeats * len(questions)
    if not total:
        raise BenchError("there are no questions to run")
    runner = ClaudeRunner(timeout=int(raw.get("timeout", 300)), max_turns=int(raw.get("maxTurns", 25)))
    with _job_lock:
        if _job.running:
            raise BenchError("a benchmark is already running")
        _job = Job(project, total)
        threading.Thread(target=_work, args=(_job, project, config, runner, toolkit), daemon=True).start()
    return _job.status()


@router.get("/status")
def status():
    return _job.status()


@router.post("/stop")
def stop():
    _job.stop.set()
    return _job.status()


@router.post("/report")
def run_report(body: dict[str, Any] = Body(...)):
    project, _ = _project(body)
    record, rows = runs.load_run(project, int(body["runId"]))
    return {"record": record, "rows": rows, "markdown": report.render(record, rows)}

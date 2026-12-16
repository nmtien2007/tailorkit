"""One benchmark run: sandbox, interleaved calls, grading, cost cap, stored results (spec FR-9..FR-17)."""
from __future__ import annotations

import json
import random
import subprocess
import threading
from collections.abc import Callable
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from ..security import SECRET_CONTENT_PATTERNS
from . import BenchError, grading, metrics, sandbox
from . import qaset as qasets

DRY_RUN_QUESTIONS = 5


@dataclass(frozen=True)
class RunConfig:
    set_id: str = "default"
    model: str = "sonnet"
    judge_model: str = "haiku"
    repeats: int = 3
    concurrency: int = 4
    cost_cap: float = 20.0
    threshold: float = 0.9
    dry_run: bool = False
    exclude: tuple[str, ...] = ()
    allow: tuple[str, ...] = ()
    keep_sandbox: bool = False


def redact(text: str) -> str:
    for _, pattern in SECRET_CONTENT_PATTERNS:
        text = pattern.sub("[redacted]", text)
    return text


def git_state(project: Path) -> dict[str, Any]:
    def git(*args: str) -> str | None:
        try:
            done = subprocess.run(["git", "-C", str(project), "--no-optional-locks", *args], capture_output=True, text=True, timeout=30)
        except (OSError, subprocess.TimeoutExpired):
            return None
        return done.stdout.strip() if done.returncode == 0 else None

    commit = git("rev-parse", "HEAD")
    return {"commit": commit, "dirty": bool(git("status", "--porcelain")) if commit else None}


def runs_dir(project: str) -> Path:
    return qasets.bench_dir(project) / "runs"


def run_ids(project: str) -> list[int]:
    return sorted(int(p.name) for p in runs_dir(project).glob("*") if p.name.isdigit() and (p / "run.json").exists())


def load_run(project: str, run_id: int | None = None) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    ids = run_ids(project)
    if not ids or (run_id is not None and run_id not in ids):
        raise BenchError("no such run")
    folder = runs_dir(project) / str(run_id or ids[-1])
    record = json.loads((folder / "run.json").read_text("utf-8"))
    results = folder / "results.jsonl"
    rows = [json.loads(line) for line in results.read_text("utf-8").splitlines()] if results.exists() else []
    return record, rows


def _new_run_dir(project: str) -> tuple[int, Path]:
    qasets.ensure_gitignore(project)
    run_id = max((int(p.name) for p in runs_dir(project).glob("*") if p.name.isdigit()), default=0) + 1
    folder = runs_dir(project) / str(run_id)
    (folder / "transcripts").mkdir(parents=True)
    return run_id, folder


def plan_tasks(questions: list[dict[str, Any]], repeats: int, seed: int) -> list[tuple[dict[str, Any], str, int]]:
    """Questions shuffled per repeat; the two sides of a question run next to each other, alternating who goes first."""
    rng = random.Random(seed)
    tasks = []
    for repeat in range(1, repeats + 1):
        order = list(questions)
        rng.shuffle(order)
        for index, question in enumerate(order):
            sides = sandbox.SIDES if (index + repeat) % 2 else sandbox.SIDES[::-1]
            tasks.extend((question, side, repeat) for side in sides)
    return tasks


class _Run:
    def __init__(self, config: RunConfig, runner: Any, box: sandbox.Sandbox, folder: Path, rubric: str):
        self.config, self.runner, self.box, self.folder, self.rubric = config, runner, box, folder, rubric
        self.judge_cwd = box.base / "judge"
        self.judge_cwd.mkdir()
        self.spent = 0.0
        self.judge_spent = 0.0
        self.judge_calls = 0
        self.lock = threading.Lock()

    def _charge(self, cost: float, judge: bool = False) -> None:
        with self.lock:
            self.spent += cost
            if judge:
                self.judge_spent += cost
                self.judge_calls += 1

    def _budget(self) -> float:
        return max(0.01, self.config.cost_cap - self.spent)

    def one(self, question: dict[str, Any], side: str, repeat: int) -> dict[str, Any]:
        other = "native" if side == "tailorkit" else "tailorkit"
        reply = self.runner.ask(question["prompt"], self.box.side(side), self.config.model, budget=self._budget(),
                                hidden=(self.box.source, self.box.side(other)))
        self._charge(reply.cost_usd)
        name = f"{question['id']}-{side}-{repeat}.jsonl"
        (self.folder / "transcripts" / name).write_text(redact("\n".join(reply.transcript)) + "\n", "utf-8")
        row = {k: v for k, v in asdict(reply).items() if k not in ("transcript", "structured")}
        row.update(question_id=question["id"], side=side, repeat=repeat, answer=redact(reply.answer),
                   transcript_ref=f"transcripts/{name}", correct=False, score=None, judge_reason="", failure_cause=None)
        if not reply.error:
            self._grade(question, reply.answer, row)
        return row

    def _grade(self, question: dict[str, Any], answer: str, row: dict[str, Any]) -> None:
        if question["grading"] != "judge":
            row["correct"], row["judge_reason"] = grading.grade_rule(question, answer)
            return
        verdict = self.runner.judge(grading.judge_prompt(question, self.rubric, answer), self.judge_cwd, self.config.judge_model,
                                    grading.JUDGE_SCHEMA, budget=self._budget())
        self._charge(verdict.cost_usd, judge=True)
        data = verdict.structured
        if verdict.error or not isinstance(data, dict) or not isinstance(data.get("score"), (int, float)):
            row["error"] = f"judge failed: {verdict.error or 'no score returned'}"
            return
        row["score"] = float(data["score"])
        row["judge_reason"] = redact(str(data.get("reason", "")))
        row["correct"] = row["score"] >= grading.JUDGE_PASS


def _execute(run: _Run, tasks: list[tuple[dict[str, Any], str, int]], on_row: Callable[[dict[str, Any]], None],
             stop: threading.Event) -> bool:
    """Run with bounded concurrency; stop scheduling at the cost cap or on request. Returns False if tasks were left."""
    pending = list(reversed(tasks))
    active: set[Future] = set()
    with ThreadPoolExecutor(max_workers=run.config.concurrency) as pool:
        while pending or active:
            while pending and len(active) < run.config.concurrency and run.spent < run.config.cost_cap and not stop.is_set():
                active.add(pool.submit(run.one, *pending.pop()))
            if not active:
                break
            done, active = wait(active, return_when=FIRST_COMPLETED)
            for future in done:
                on_row(future.result())
    return not pending


def estimate_full_cost(rows: list[dict[str, Any]], questions: list[dict[str, Any]], repeats: int,
                       judge_cost: float) -> float:
    per_side = {s: [r["cost_usd"] for r in rows if r["side"] == s and not r["error"]] for s in sandbox.SIDES}
    answers = sum(sum(v) / len(v) for v in per_side.values() if v)
    judged = sum(q["grading"] == "judge" for q in questions)
    return repeats * (len(questions) * answers + judged * len(sandbox.SIDES) * judge_cost)


def run_benchmark(project: str, config: RunConfig, runner: Any,
                  progress: Callable[[dict[str, Any], float], None] | None = None,
                  stop: threading.Event | None = None, toolkit: dict[str, str] | None = None) -> dict[str, Any]:
    stop = stop or threading.Event()
    if config.repeats < 1 or config.concurrency < 1 or config.cost_cap <= 0:
        raise BenchError("repeats, concurrency and cost cap must be positive")
    data = qasets.load(project, config.set_id)
    qasets.save(project, data)   # validates hand edits and bumps the version
    questions = data["questions"]
    selected = questions
    repeats = config.repeats
    if config.dry_run:
        selected = [q for q in questions if q["split"] == "train"][:DRY_RUN_QUESTIONS]
        repeats = 1
    if not selected:
        raise BenchError("the question set has no questions to run")

    box = sandbox.create(project, config.exclude, config.allow, toolkit)
    try:
        run_id, folder = _new_run_dir(project)
        if not config.dry_run:
            qasets.lock_splits(data)
            qasets.save(project, data)
        record: dict[str, Any] = {
            "id": run_id, "kind": "dry_run" if config.dry_run else "full", "status": "running",
            "started_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "set_id": config.set_id, "set_version": data["version"], "project": git_state(box.source),
            "config_snapshot_hash": box.toolkit_hash, "toolkit_source": "installed" if toolkit is None else "preview",
                "stripped_from_native": box.stripped,
            "config": {**asdict(config), "repeats": repeats}, "runner": runner.version(),
            "os_isolation": bool(runner.bwrap), "max_turns": runner.max_turns, "timeout": runner.timeout,
            "max_output_tokens": runner.max_output_tokens,
            "splits": {q["id"]: q["split"] for q in selected},
            "questions": {q["id"]: {"prompt": q["prompt"], "reference": q["reference"]} for q in selected},
        }

        def write_record() -> None:
            (folder / "run.json").write_text(json.dumps(record, indent=2, ensure_ascii=False) + "\n", "utf-8")

        write_record()
        run = _Run(config, runner, box, folder, data["judge_rubric"])
        rows: list[dict[str, Any]] = []
        with open(folder / "results.jsonl", "a", encoding="utf-8") as out:
            def on_row(row: dict[str, Any]) -> None:
                rows.append(row)
                out.write(json.dumps(row, ensure_ascii=False) + "\n")
                out.flush()
                if progress:
                    progress(row, run.spent)

            record["status"] = "failed"
            try:
                complete = _execute(run, plan_tasks(selected, repeats, run_id), on_row, stop)
                record["status"] = "done" if complete else "stopped_user" if stop.is_set() else "stopped_cost"
            finally:
                record["cost_spent"] = run.spent
                record["changed_source_files"] = box.changed_source_files()
                if record["changed_source_files"]:
                    record["status"] = "failed"
                write_record()

        record["summary"] = metrics.summarize(rows, record["splits"], config.threshold,
                                              record["status"] == "done" and not config.dry_run)
        if config.dry_run:
            judge_cost = run.judge_spent / run.judge_calls if run.judge_calls else 0.0
            record["estimated_full_cost"] = estimate_full_cost(rows, questions, config.repeats, judge_cost)
        write_record()
        return record
    finally:
        if config.keep_sandbox:
            print(f"sandbox kept at {box.base}")
        else:
            box.remove()

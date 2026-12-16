"""Q&A sets: .tailorkit/benchmark/sets/<id>.json, import/export, train/test split (spec FR-1..FR-4)."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import os
import re
from pathlib import Path
from typing import Any

from . import BenchError

BENCH_DIR = ".tailorkit/benchmark"
GRADINGS = ("exact", "keyword", "judge")
SPLITS = ("train", "test")
TEST_SHARE = 0.2
LIST_FIELDS = ("keywords_required", "keywords_forbidden", "tags")
FIELDS = ("id", "prompt", "reference", "grading", "keywords_required", "keywords_forbidden", "rubric", "tags", "split")
DEFAULT_RUBRIC = ("Correct when the answer states the same facts as the reference answer and contradicts none of them. "
                  "Extra accurate detail is fine. Wording and language do not matter.")


def bench_dir(project: str | os.PathLike[str]) -> Path:
    return Path(project) / BENCH_DIR


def set_path(project: str, set_id: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", set_id):
        raise BenchError("set id may only contain letters, digits, '-' and '_'")
    return bench_dir(project) / "sets" / f"{set_id}.json"


def new_set(set_id: str) -> dict[str, Any]:
    return {"id": set_id, "name": set_id, "version": 0, "content_hash": "", "split_locked": False,
            "locked_splits": {}, "judge_rubric": DEFAULT_RUBRIC, "questions": []}


def load(project: str, set_id: str, *, create: bool = False) -> dict[str, Any]:
    path = set_path(project, set_id)
    if not path.exists():
        if create:
            return new_set(set_id)
        raise BenchError(f"no question set '{set_id}': add or import questions first")
    try:
        data = json.loads(path.read_text("utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise BenchError(f"cannot read {path}: {exc}") from exc
    return {**new_set(set_id), **data}


def next_id(questions: list[dict[str, Any]]) -> str:
    numbers = [int(m.group(1)) for q in questions if (m := re.fullmatch(r"Q(\d+)", str(q.get("id", ""))))]
    return f"Q{max(numbers, default=0) + 1:02d}"


def _as_list(value: Any) -> list[str]:
    if value is None:
        return []
    parts = value.split(";") if isinstance(value, str) else value
    return [str(p).strip() for p in parts if str(p).strip()]


def normalize(row: dict[str, Any]) -> dict[str, Any]:
    """One question in canonical shape; raises BenchError naming the bad field."""
    q: dict[str, Any] = {key: _as_list(row.get(key)) if key in LIST_FIELDS else str(row.get(key) or "").strip() for key in FIELDS}
    q["grading"] = q["grading"] or "judge"
    if not q["prompt"]:
        raise BenchError("prompt is empty")
    if q["grading"] not in GRADINGS:
        raise BenchError(f"grading must be one of {', '.join(GRADINGS)}")
    if q["split"] not in ("", *SPLITS):
        raise BenchError("split must be train, test or empty")
    if q["grading"] == "keyword" and not q["keywords_required"]:
        raise BenchError("keyword grading needs keywords_required")
    if q["grading"] != "keyword" and not q["reference"]:
        raise BenchError(f"{q['grading']} grading needs a reference answer")
    return q


def assign_splits(questions: list[dict[str, Any]]) -> None:
    """Give unsplit questions a split: TEST_SHARE go to test, stratified by first tag, deterministic."""
    groups: dict[str, list[dict[str, Any]]] = {}
    for q in questions:
        groups.setdefault(q["tags"][0] if q["tags"] else "", []).append(q)
    # running totals across groups, so many tiny tags still yield TEST_SHARE overall
    seen = 0
    tests = 0
    for tag in sorted(groups):
        group = sorted(groups[tag], key=lambda q: hashlib.sha256(q["prompt"].encode()).hexdigest())
        seen += len(group)
        tests += sum(q["split"] == "test" for q in group)
        for q in (q for q in group if not q["split"]):
            q["split"] = "test" if tests < int(seen * TEST_SHARE + 0.5) else "train"
            tests += q["split"] == "test"


def content_hash(qaset: dict[str, Any]) -> str:
    payload = [qaset["judge_rubric"], qaset["questions"]]
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]


def ensure_gitignore(project: str) -> None:
    """Sets are meant to be committed, run results are not."""
    path = bench_dir(project) / ".gitignore"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("runs/\n", "utf-8")


def save(project: str, qaset: dict[str, Any]) -> None:
    """Validate, assign splits, enforce the split lock, bump the version on change, write atomically."""
    questions = []
    ids: set[str] = set()
    for raw in qaset["questions"]:
        q = normalize(raw)
        q["id"] = q["id"] or next_id(questions + qaset["questions"])
        if q["id"] in ids:
            raise BenchError(f"duplicate question id {q['id']}")
        ids.add(q["id"])
        locked = qaset["locked_splits"].get(q["id"])
        if locked and q["split"] not in ("", locked):
            raise BenchError(f"{q['id']}: split is locked to '{locked}' since the first run")
        q["split"] = q["split"] or locked or ""
        questions.append(q)
    assign_splits(questions)
    qaset["questions"] = questions
    if (digest := content_hash(qaset)) != qaset["content_hash"]:
        qaset["version"] += 1
        qaset["content_hash"] = digest
    path = set_path(project, qaset["id"])
    ensure_gitignore(project)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(qaset, indent=2, ensure_ascii=False) + "\n", "utf-8")
    os.replace(tmp, path)


def lock_splits(qaset: dict[str, Any]) -> None:
    qaset["split_locked"] = True
    qaset["locked_splits"].update({q["id"]: q["split"] for q in qaset["questions"]})


def import_file(qaset: dict[str, Any], file: Path) -> tuple[int, list[str]]:
    """Append or replace (by id) from CSV/JSON. All or nothing: returns (count, per-row errors)."""
    text = file.read_text("utf-8-sig")
    if file.suffix.lower() == ".json":
        data = json.loads(text)
        rows = data.get("questions") if isinstance(data, dict) else data
        if not isinstance(rows, list):
            raise BenchError("JSON must be a list of questions or an object with 'questions'")
        first_line = 1
    else:
        rows = list(csv.DictReader(io.StringIO(text)))
        first_line = 2
    parsed: list[dict[str, Any]] = []
    errors: list[str] = []
    for number, row in enumerate(rows, first_line):
        try:
            if not isinstance(row, dict):
                raise BenchError("not an object")
            parsed.append(normalize(row))
        except BenchError as exc:
            errors.append(f"row {number}: {exc}")
    if errors:
        return 0, errors
    for q in parsed:
        q["id"] = q["id"] or next_id(qaset["questions"] + parsed)
        existing = next((i for i, old in enumerate(qaset["questions"]) if old["id"] == q["id"]), None)
        if existing is None:
            qaset["questions"].append(q)
        else:
            qaset["questions"][existing] = q
    return len(parsed), []


def export_file(qaset: dict[str, Any], file: Path) -> None:
    if file.suffix.lower() == ".json":
        file.write_text(json.dumps({"questions": qaset["questions"]}, indent=2, ensure_ascii=False) + "\n", "utf-8")
        return
    with open(file, "w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, FIELDS, extrasaction="ignore")
        writer.writeheader()
        for q in qaset["questions"]:
            writer.writerow({k: ";".join(q[k]) if k in LIST_FIELDS else q.get(k, "") for k in FIELDS})

"""Benchmark core, with a fake runner: no API calls."""
import hashlib
import json
import time
from pathlib import Path

import pytest

from tailorkit.benchmark import BenchError, metrics, qaset, run, sandbox
from tailorkit.benchmark.claude import Reply, parse_stream
from tailorkit.cli import main


def _project(tmp_path: Path) -> Path:
    root = tmp_path / "proj"
    files = {"app.py": "FEE = 30000\n", "CLAUDE.md": "toolkit\n", ".claude/skills/pay/SKILL.md": "skill\n",
             ".env": "KEY=1\n", ".claude/settings.json": "{}"}
    for rel, text in files.items():
        (root / rel).parent.mkdir(parents=True, exist_ok=True)
        (root / rel).write_text(text)
    manifest = {"files": [{"path": p} for p in ("CLAUDE.md", ".claude/skills/pay/SKILL.md")]}
    (root / ".tailorkit").mkdir()
    (root / ".tailorkit/manifest.json").write_text(json.dumps(manifest))
    return root


class FakeRunner:
    """The tailorkit side (it has the skill) answers correctly; native does not."""
    bwrap, max_turns, timeout, max_output_tokens = None, 25, 300, None

    def __init__(self):
        self.seen = []

    def version(self):
        return "fake"

    def ask(self, prompt, cwd, model, *, budget, hidden=()):
        self.seen.append((cwd.name, sorted(p.relative_to(cwd).as_posix() for p in cwd.rglob("*") if p.is_file())))
        answer = "30000" if (cwd / "CLAUDE.md").exists() else "unknown"
        return Reply(answer=answer, tokens_in=100, tokens_out=10, cost_usd=0.01, latency_ms=1000, ttft_ms=100)

    def judge(self, prompt, cwd, model, schema, *, budget):
        return Reply(structured={"score": 1.0 if "<answer>\n30000" in prompt else 0.0, "reason": "r"}, cost_usd=0.001)


def _add_questions(root: Path, count: int = 5, grading: str = "exact") -> None:
    data = qaset.load(str(root), "default", create=True)
    data["questions"] += [{"prompt": f"fee {i}?", "reference": "30000", "grading": grading, "tags": "pay"} for i in range(count)]
    qaset.save(str(root), data)


def _digest(root: Path) -> dict[str, str]:
    return {p.as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob("*") if p.is_file() and "benchmark" not in p.parts}


def test_run_compares_sides_and_never_touches_source(tmp_path):
    root = _project(tmp_path)
    _add_questions(root, grading="judge")
    before = _digest(root)
    runner = FakeRunner()
    record = run.run_benchmark(str(root), run.RunConfig(repeats=3, concurrency=2), runner)

    assert _digest(root) == before and record["changed_source_files"] == []
    test = record["summary"]["splits"]["test"]
    assert test["tailorkit"]["accuracy"] == 1.0 and test["native"]["accuracy"] == 0.0
    assert record["summary"]["verdict"] == "pass" and len(runner.seen) == 5 * 3 * 2
    files = dict(runner.seen)
    assert files["native"] == ["app.py"]
    assert files["tailorkit"] == [".claude/skills/pay/SKILL.md", "CLAUDE.md", "app.py"]
    with pytest.raises(BenchError, match="locked"):
        data = qaset.load(str(root), "default")
        data["questions"][0]["split"] = "test" if data["questions"][0]["split"] == "train" else "train"
        qaset.save(str(root), data)


def test_cost_cap_stops_the_run(tmp_path):
    root = _project(tmp_path)
    _add_questions(root)
    record = run.run_benchmark(str(root), run.RunConfig(concurrency=1, cost_cap=0.035), FakeRunner())
    assert record["status"] == "stopped_cost" and record["summary"]["verdict"] == "inconclusive"
    assert record["cost_spent"] == pytest.approx(0.04)


def test_dry_run_estimates_and_does_not_lock(tmp_path):
    root = _project(tmp_path)
    _add_questions(root, 10)
    record = run.run_benchmark(str(root), run.RunConfig(dry_run=True), FakeRunner())
    assert record["estimated_full_cost"] == pytest.approx(10 * 3 * 0.02)
    assert not qaset.load(str(root), "default")["split_locked"]


def test_missing_toolkit_is_rejected(tmp_path):
    with pytest.raises(BenchError, match="manifest"):
        sandbox.create(str(tmp_path))


def test_import_is_all_or_nothing_with_row_errors(tmp_path):
    file = tmp_path / "q.csv"
    file.write_text("prompt,reference,grading\nok?,yes,exact\n,no,exact\nbad?,x,guess\n")
    data = qaset.new_set("default")
    count, errors = qaset.import_file(data, file)
    assert count == 0 and data["questions"] == []
    assert [e.split(":")[0] for e in errors] == ["row 3", "row 4"]


def test_split_is_80_20_even_with_unique_tags():
    questions = [{"prompt": str(i), "tags": [str(i)], "split": ""} for i in range(20)]
    qaset.assign_splits(questions)
    assert sum(q["split"] == "test" for q in questions) == 4


def test_cli_add_and_list(tmp_path, capsys):
    assert main(["bench", "add", str(tmp_path), "--prompt", "q?", "--reference", "a"]) == 0
    assert main(["bench", "list", str(tmp_path)]) == 0
    assert "Q01" in capsys.readouterr().out
    assert (tmp_path / ".tailorkit/benchmark/.gitignore").read_text() == "runs/\n"


def test_stream_parsing_counts_all_models_and_first_text():
    lines = [
        (0.2, json.dumps({"type": "stream_event", "parent_tool_use_id": "t", "event": {"delta": {"type": "text_delta"}}})),
        (0.5, json.dumps({"type": "stream_event", "event": {"delta": {"type": "text_delta"}}})),
        (1.0, json.dumps({"type": "result", "result": "hi", "total_cost_usd": 0.5, "modelUsage": {
            "a": {"inputTokens": 1, "outputTokens": 2, "cacheReadInputTokens": 3, "cacheCreationInputTokens": 4},
            "b": {"inputTokens": 10, "outputTokens": 20}}})),
    ]
    reply = parse_stream(lines)
    assert (reply.ttft_ms, reply.latency_ms, reply.tokens_in, reply.tokens_out) == (500, 1000, 18, 22)
    assert parse_stream([]).error


def test_metric_formulas():
    low, high = metrics.wilson(0.9, 40)
    assert (round(low, 3), round(high, 3)) == (0.769, 0.96)
    rows = [{"question_id": str(i), "repeat": 1, "side": s, "correct": s == "tailorkit", "error": None}
            for i in range(6) for s in ("native", "tailorkit")]
    assert metrics.mcnemar(rows)["p_value"] == pytest.approx(0.03125)


def test_web_endpoints_run_a_job(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from tailorkit.api import create_app
    from tailorkit.benchmark import web

    class Runner(FakeRunner):
        def __init__(self, **_):
            super().__init__()

    monkeypatch.setattr(web, "ClaudeRunner", Runner)
    root = _project(tmp_path)
    client = TestClient(create_app(), base_url="http://127.0.0.1")
    body = {"path": str(root)}
    state = client.post("/api/bench/state", json=body).json()
    assert state["set"]["questions"] == []
    assert client.post("/api/bench/toolkits", json=body).json()["installed"] == {"files": 2, "error": None}
    question = {"prompt": "fee?", "reference": "30000", "grading": "exact", "split": "train"}
    assert client.post("/api/bench/save", json={**body, "version": 0, "questions": [question]}).status_code == 200
    assert client.post("/api/bench/save", json={**body, "version": 0, "questions": []}).status_code == 422   # stale

    assert client.post("/api/bench/run", json={**body, "config": {"repeats": 1}}).status_code == 200
    for _ in range(200):
        job = client.get("/api/bench/status").json()
        if not job["running"]:
            break
        time.sleep(0.02)
    assert job["error"] is None and job["done"] == job["total"] == 2
    data = client.post("/api/bench/report", json={**body, "runId": job["runId"]}).json()
    assert data["record"]["status"] == "done" and len(data["rows"]) == 2
    assert data["record"]["toolkit_source"] == "installed"

    spec = client.post("/api/scan", json=body).json()["spec"]
    preview_run = {**body, "config": {"repeats": 1}, "source": "preview", "spec": spec}
    assert client.post("/api/bench/run", json=preview_run).status_code == 200
    for _ in range(200):
        job = client.get("/api/bench/status").json()
        if not job["running"]:
            break
        time.sleep(0.02)
    assert job["error"] is None
    data = client.post("/api/bench/report", json={**body, "runId": job["runId"]}).json()
    assert data["record"]["toolkit_source"] == "preview" and "Toolkit tested: preview" in data["markdown"]
    # the page warns "toolkit changed" by comparing these two hashes
    current = client.post("/api/bench/toolkits", json={**body, "spec": spec}).json()["preview"]["hash"]
    assert current == data["record"]["config_snapshot_hash"]
    assert client.post("/api/bench/state", json=body).json()["history"][0]["toolkitHash"] == current


def test_web_dry_run_splits_a_hand_written_set(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from tailorkit.api import create_app
    from tailorkit.benchmark import web

    class Runner(FakeRunner):
        def __init__(self, **_):
            super().__init__()

    monkeypatch.setattr(web, "ClaudeRunner", Runner)
    monkeypatch.setattr(web, "_job", web.Job())
    root = _project(tmp_path)
    path = qaset.set_path(str(root), "default")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"questions": [{"id": "Q01", "prompt": "p", "reference": "r", "split": ""}]}), "utf-8")
    client = TestClient(create_app(), base_url="http://127.0.0.1")
    response = client.post("/api/bench/run", json={"path": str(root), "config": {"dryRun": True}})
    assert response.status_code == 200, response.text
    for _ in range(500):
        if not client.get("/api/bench/status").json()["running"]:
            break
        time.sleep(0.01)
    assert client.get("/api/bench/status").json()["error"] is None


def test_manifest_under_dot_claude_is_read_and_kept_out_of_the_sandbox(tmp_path: Path) -> None:
    root = _project(tmp_path)
    new = root / sandbox.MANIFEST
    new.parent.mkdir(parents=True)
    (root / sandbox.NEUTRAL_MANIFEST).rename(new)
    assert sandbox.toolkit_files(root) == ["CLAUDE.md", ".claude/skills/pay/SKILL.md"]
    assert sandbox.MANIFEST not in list(sandbox.iter_files(root))

"""Endpoints used by the web UI."""
from fastapi.testclient import TestClient

from test_benchmark import FakeRunner

from tailorkit.api import create_app
from tailorkit.benchmark import sandbox, web
from tailorkit.benchmark.run import RunConfig, run_benchmark


def _client() -> TestClient:
    return TestClient(create_app(), base_url="http://127.0.0.1")


def _project(tmp_path):
    (tmp_path / "app").mkdir()
    (tmp_path / "app" / "__init__.py").write_text("")
    (tmp_path / "app" / "models.py").write_text("class User:\n    pass\n")
    (tmp_path / "app" / "main.py").write_text("from app.models import User\n")
    (tmp_path / ".env").write_text("TOKEN=do-not-read\n")
    (tmp_path / "CLAUDE.md").write_text("# mine\n")
    return tmp_path


def test_map_returns_graph_without_secrets(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    res = _client().post("/api/map", json={"path": str(_project(tmp_path))})
    assert res.status_code == 200
    data = res.json()
    assert ["app/main.py", "app/models.py"] in data["edges"]
    assert {m["path"] for m in data["modules"]} == {"app"}
    assert "do-not-read" not in res.text


def test_map_requires_path():
    assert _client().post("/api/map", json={}).status_code == 422


def test_preview_carries_diff_only_for_clashing_files(tmp_path):
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))}).json()["spec"]
    files = {f["path"]: f for f in client.post("/api/preview", json={"spec": spec}).json()["files"]}
    assert "-# mine" in files["CLAUDE.md"]["diff"]
    assert files[".claude/agents/reviewer.md"]["diff"] is None


def test_browse_lists_folders_first_and_hides_dot_entries(tmp_path):
    root = _project(tmp_path)
    (root / ".git").mkdir()
    res = _client().post("/api/browse", json={"path": str(root)})
    data = res.json()
    assert [(e["name"], e["isDir"]) for e in data["entries"]] == [("app", True), ("CLAUDE.md", False)]
    assert data["parent"] == str(root.resolve().parent)
    assert "do-not-read" not in res.text
    shown = _client().post("/api/browse", json={"path": str(root), "showHidden": True}).json()
    assert {".git", ".env"} <= {e["name"] for e in shown["entries"]}


def test_browse_defaults_to_home_and_rejects_bad_paths(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    (tmp_path / "Documents").mkdir()
    client = _client()
    data = client.post("/api/browse", json={}).json()
    assert data["path"] == str(tmp_path.resolve())
    assert [p["name"] for p in data["places"]] == ["Home", "Documents", "Computer"]
    assert client.post("/api/browse", json={"path": "relative/dir"}).status_code == 422
    assert client.post("/api/browse", json={"path": str(tmp_path / "missing")}).status_code == 422


def test_example_scans_the_bundled_project_and_exports(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path))
    client = _client()
    res = client.post("/api/example", json={})
    assert res.status_code == 200
    data = res.json()
    assert data["spec"]["project"]["name"] == "sample_project"
    preview = client.post("/api/preview", json={"spec": data["spec"]}).json()
    assert preview["blocked"] is False
    assert client.post("/api/export", json={"spec": data["spec"]}).status_code == 200
    assert client.post("/api/map", json={"path": data["spec"]["project"]["path"]}).status_code == 200


def test_preview_with_builtin_codebase_map_counts_its_tokens(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))})
    spec = spec.json()["spec"]
    spec["options"]["codebaseMap"] = "builtin"
    res = client.post("/api/preview", json={"spec": spec})
    assert res.status_code == 200
    data = res.json()
    mapfile = next(f for f in data["files"] if f["path"] == "docs/ai/codebase-map.md")
    assert mapfile["tokens"] > 0
    assert data["estimates"]["total"] == sum(data["estimates"]["files"].values())


def test_benchmark_tests_the_preview_without_installing_it(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path))
    client = _client()
    spec = client.post("/api/example", json={}).json()["spec"]
    project = spec["project"]["path"]
    assert project.startswith(str(tmp_path.resolve()))
    assert client.post("/api/bench/state", json={"path": project}).json()["set"]["questions"]
    found = client.post("/api/bench/toolkits", json={"path": project, "spec": spec}).json()
    assert found["preview"]["files"] > 0 and found["preview"]["error"] is None
    assert found["installed"] == {"files": 0, "error": None}

    files = web._preview_toolkit(project, spec)
    runner = FakeRunner()
    record = run_benchmark(project, RunConfig(dry_run=True), runner, toolkit=files)
    assert record["status"] == "done" and record["changed_source_files"] == []
    assert record["toolkit_source"] == "preview"
    seen = dict(runner.seen)
    assert "CLAUDE.md" in seen["tailorkit"] and "CLAUDE.md" not in seen["native"]
    # nothing was installed, so the Preview still shows no clashes
    assert all(f["diff"] is None for f in client.post("/api/preview", json={"spec": spec}).json()["files"])


def test_preview_replaces_the_installed_toolkit_and_keeps_own_files(tmp_path):
    root = _project(tmp_path)   # has its own CLAUDE.md
    (root / "old.md").write_text("installed earlier\n")
    (root / ".tailorkit").mkdir()
    (root / ".tailorkit" / "manifest.json").write_text('{"files": [{"path": "old.md"}]}')
    box = sandbox.create(str(root), toolkit={"new.md": "new", "CLAUDE.md": "generated"})
    try:
        native, kit = box.side("native"), box.side("tailorkit")
        assert not (native / "old.md").exists() and not (kit / "old.md").exists()
        assert not (native / "new.md").exists() and (kit / "new.md").read_text() == "new"
        assert (native / "CLAUDE.md").read_text() == "# mine\n" and (kit / "CLAUDE.md").read_text() == "generated"
        assert box.changed_source_files() == []
    finally:
        box.remove()


def test_toolkits_rejects_a_preview_of_another_project(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    client = _client()
    spec = client.post("/api/example", json={}).json()["spec"]
    found = client.post("/api/bench/toolkits", json={"path": str(tmp_path), "spec": spec}).json()
    assert "another project" in found["preview"]["error"]

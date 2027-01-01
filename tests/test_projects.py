"""Kept projects: scan once, save drafts, reopen them."""
import io
import json
import stat
import threading
import zipfile
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from tailorkit import projects, store
from tailorkit.api import create_app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TAILORKIT_HOME", str(tmp_path / "data"))
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    return TestClient(create_app(), base_url="http://127.0.0.1")


def _project(tmp_path, name="shop"):
    root = tmp_path / name
    (root / "app").mkdir(parents=True)
    (root / "app" / "main.py").write_text("print('hi')\n")
    (root / "pyproject.toml").write_text('[project]\nname = "shop"\n')
    return root


def _files(root):
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}


def _add(client, root):
    return client.post("/api/projects", json={"path": str(root)}).json()


def _save(client, project, **changes):
    draft = {**{k: project["state"][k] for k in ("spec", "answers", "overrides", "step")}, **changes}
    return client.put(f"/api/projects/{project['id']}/draft", json={"revision": project["revision"], "draft": draft})


def _open(client, project_id):
    return client.get(f"/api/projects/{project_id}").json()


def test_a_folder_is_kept_once_and_reopened_without_a_scan(client, tmp_path, monkeypatch):
    root = _project(tmp_path)
    before = _files(root)
    first = _add(client, root)
    assert first["created"]
    monkeypatch.setattr(projects, "scan_project", lambda *a: pytest.fail("scanned again"))
    assert _add(client, root) == {"id": first["id"], "created": False}
    project = _open(client, first["id"])
    assert project["status"] == "ok" and project["state"]["spec"]["project"]["path"] == str(root.resolve())
    assert [p["id"] for p in client.get("/api/projects").json()["projects"]] == [first["id"]]
    assert _files(root) == before, "the project is never written"


def test_data_is_private_to_the_user(client, tmp_path):
    project_id = _add(client, _project(tmp_path))["id"]
    data = tmp_path / "data"
    for path in (data, data / "data_source" / project_id / "draft"):
        assert stat.S_IMODE(path.stat().st_mode) == 0o700
    for path in (data / "tailorkit.db", data / "data_source" / project_id / "draft" / "state.json"):
        assert stat.S_IMODE(path.stat().st_mode) == 0o600


def test_a_draft_survives_and_a_stale_tab_cannot_overwrite_it(client, tmp_path):
    project = _open(client, _add(client, _project(tmp_path))["id"])
    spec = {**project["state"]["spec"], "team": {"size": 9}}
    assert _save(client, project, spec=spec, step=5).json() == {"revision": 1}
    assert _save(client, project, step=2).status_code == 409   # still holds revision 0
    again = _open(client, project["id"])
    assert again["state"]["spec"]["team"] == {"size": 9} and again["state"]["step"] == 5


def test_a_draft_must_belong_to_the_project(client, tmp_path):
    project = _open(client, _add(client, _project(tmp_path))["id"])
    spec = project["state"]["spec"]
    foreign = {**spec, "project": {**spec["project"], "path": str(tmp_path)}}
    assert _save(client, project, spec=foreign).status_code == 422
    assert _save(client, project, step=99).status_code == 422


def test_changes_to_the_project_are_reported_and_rescan_keeps_the_users_edits(client, tmp_path):
    root = _project(tmp_path)
    project = _open(client, _add(client, root)["id"])
    spec = project["state"]["spec"]
    facts = {**spec["project"]["facts"], "monorepo": True}
    mine = {**spec, "team": {"size": 7}, "project": {**spec["project"], "facts": facts}}
    assert _save(client, project, spec=mine, answers={"structure.legacy": ["old/**"]}).status_code == 200
    (root / ".claude" / "agents").mkdir(parents=True)
    (root / ".claude" / "agents" / "helper.md").write_text("---\nname: helper\ndescription: helps\n---\nHelp.\n")
    (root / "app" / "web.ts").write_text("export const a = 1;\n" * 50)
    assert _open(client, project["id"])["status"] == "changed"

    fresh = client.post(f"/api/projects/{project['id']}/rescan").json()
    assert fresh["status"] == "ok" and fresh["revision"] == 2
    new = fresh["state"]["spec"]
    assert new["team"] == {"size": 7} and new["project"]["facts"]["monorepo"] is True
    assert [i["name"] for i in new["existingToolkit"]] == ["helper"]
    assert "typescript" in {lang["name"] for lang in new["project"]["facts"]["languages"]}
    assert fresh["state"]["answers"] == {"structure.legacy": ["old/**"]}


def test_a_moved_folder_can_be_pointed_at_again(client, tmp_path):
    root = _project(tmp_path)
    project_id = _add(client, root)["id"]
    moved = root.rename(tmp_path / "elsewhere")
    assert _open(client, project_id)["status"] == "missing"
    assert client.post(f"/api/projects/{project_id}/rescan").status_code == 400
    res = client.patch(f"/api/projects/{project_id}", json={"path": str(moved), "name": "Shop"})
    assert res.json()["status"] == "ok" and res.json()["name"] == "Shop"
    assert _open(client, project_id)["state"]["spec"]["project"]["path"] == str(moved.resolve())


def test_the_saved_draft_is_what_gets_exported(client, tmp_path):
    project = _open(client, _add(client, _project(tmp_path))["id"])
    spec = project["state"]["spec"]
    assert _save(client, project, spec={**spec, "targets": ["hermes"]}).status_code == 200
    res = client.post("/api/export", json={"spec": _open(client, project["id"])["state"]["spec"]})
    names = zipfile.ZipFile(io.BytesIO(res.content)).namelist()
    assert "AGENTS.md" in names and "CLAUDE.md" not in names


def test_the_map_is_kept_until_the_next_scan(client, tmp_path):
    project_id = _add(client, _project(tmp_path))["id"]
    assert _open(client, project_id)["map"] is None
    built = client.post(f"/api/projects/{project_id}/map").json()
    assert _open(client, project_id)["map"] == built
    assert client.post(f"/api/projects/{project_id}/rescan").json()["map"] is None


def test_delete_removes_only_tailorkits_data(client, tmp_path):
    root = _project(tmp_path)
    project_id = _add(client, root)["id"]
    before = _files(root)
    assert client.delete(f"/api/projects/{project_id}").status_code == 200
    assert client.get(f"/api/projects/{project_id}").status_code == 404
    assert client.delete("/api/projects/..").status_code in (404, 405)
    assert not (store.home() / "data_source" / project_id).exists() and _files(root) == before


def test_listing_runs_one_query_however_many_projects_there_are(client, tmp_path):
    for name in ("one", "two", "three"):
        _add(client, _project(tmp_path, name))
    engine = store._engine(store.home() / "tailorkit.db")
    queries: list[str] = []

    def listener(*args):
        queries.append(args[2])

    event.listen(engine, "before_cursor_execute", listener)
    try:
        assert len(client.get("/api/projects").json()["projects"]) == 3
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    assert len(queries) == 1, queries


def test_of_two_writers_holding_the_same_revision_only_one_wins(client, tmp_path):
    project = _open(client, _add(client, _project(tmp_path))["id"])
    state = project["state"]
    store.update(project["id"], 0, {**state, "step": 3}, edited=True)
    with pytest.raises(store.Conflict):
        store.update(project["id"], 0, {**state, "step": 4}, edited=True)
    assert store.read_state(project["id"])["step"] == 3


def test_dashboard_describes_projects_versions_and_unsaved_work(client, tmp_path):
    project_id = _add(client, _project(tmp_path))["id"]
    card = client.get("/api/dashboard").json()["projects"][0]
    assert card["language"] == "python" and card["files"] and card["agents"] is not None
    assert not card["unsaved"] and card["saving"] is None

    project = _open(client, project_id)
    spec = project["state"]["spec"]
    assert _save(client, project, answers={"arch.style": "none"}).status_code == 200
    edited = client.get("/api/dashboard").json()["projects"][0]
    assert edited["unsaved"] and edited["agents"] is not None

    revision = _open(client, project_id)["revision"]
    made = client.post(f"/api/projects/{project_id}/versions", json={"reason": "manual", "revision": revision, "spec": spec})
    assert made.status_code == 200, made.text
    data = client.get("/api/dashboard").json()
    assert not data["projects"][0]["unsaved"]
    assert data["totals"] == {"versions": 1, "savedToday": 1, "saving": None, "spent": 0, "runs": 0,
                              "spentThisMonth": 0, "monthlyBudget": 0}


def test_dashboard_reads_benchmark_runs(client, tmp_path):
    root = _project(tmp_path)
    project_id = _add(client, root)["id"]
    side = {"tokens": 1000}
    folder = root / ".tailorkit" / "benchmark" / "runs" / "1"
    folder.mkdir(parents=True)
    (folder / "run.json").write_text(json.dumps({
        "kind": "full", "status": "done", "started_at": "2026-12-30T10:00:00+00:00", "cost_spent": 0.5,
        "config": {"repeats": 1, "model": "sonnet"},
        "summary": {"verdict": "pass", "splits": {"all": {"native": side, "tailorkit": {"tokens": 900}}}}}))
    data = client.get("/api/dashboard").json()
    assert data["runs"][0]["projectId"] == project_id and data["runs"][0]["saving"] == -10
    assert data["projects"][0]["saving"] == -10 and data["totals"]["spent"] == 0.5


def test_dashboard_pages_and_searches_all_projects(client, tmp_path):
    ids = [_add(client, _project(tmp_path, f"shop{n}"))["id"] for n in range(8)]

    def get(**params):
        return client.get("/api/dashboard", params=params).json()

    first, last = get(), get(page=2)
    assert (first["pages"], first["total"], len(first["projects"]), len(last["projects"])) == (2, 8, 6, 2)
    assert sorted(p["id"] for p in first["projects"] + last["projects"]) == sorted(ids)
    assert get(page=99)["page"] == 2
    found = get(page=2, q="SHOP3")
    assert found["page"] == 1 and found["total"] == 8
    assert [p["path"].rsplit("/", 1)[1] for p in found["projects"]] == ["shop3"]
    assert get(q="nothing")["projects"] == []


def test_first_requests_at_once_make_the_tables_once(tmp_path, monkeypatch):
    monkeypatch.setenv("TAILORKIT_HOME", str(tmp_path / "fresh"))
    gate = threading.Barrier(8)

    def first_request(_):
        gate.wait()
        return store.read_settings()

    with ThreadPoolExecutor(8) as pool:
        assert list(pool.map(first_request, range(8))) == [None] * 8

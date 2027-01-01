"""Versions: kept milestones, exportable as they were."""
import io
import stat
import zipfile

import pytest
from sqlalchemy import event
from sqlalchemy.orm import Session
from test_projects import _add, _files, _open, _project, _save, client  # noqa: F401  (client is a fixture)

from tailorkit import store
from tailorkit.benchmark import sandbox


def _setup(client, tmp_path, own_agent=False):  # noqa: F811
    root = _project(tmp_path)
    if own_agent:
        (root / ".claude" / "agents").mkdir(parents=True)
        (root / ".claude" / "agents" / "helper.md").write_text("---\nname: helper\ndescription: helps\n---\nHelp.\n")
        (root / "CLAUDE.md").write_text("# mine\n")
    return root, _open(client, _add(client, root)["id"])


def _version(client, project, reason="manual", **extra):  # noqa: F811
    current = _open(client, project["id"])
    body = {"reason": reason, "revision": current["revision"], "spec": current["state"]["spec"], **extra}
    return client.post(f"/api/projects/{project['id']}/versions", json=body)


def _zip(res):
    assert res.status_code == 200, res.text
    with zipfile.ZipFile(io.BytesIO(res.content)) as z:
        return {n: z.read(n).decode() for n in z.namelist()}


def _export(client, project, number):  # noqa: F811
    return _zip(client.post(f"/api/projects/{project['id']}/versions/{number}/export"))


def _edit(client, project_id, **spec_changes):  # noqa: F811
    project = _open(client, project_id)
    assert _save(client, project, spec={**project["state"]["spec"], **spec_changes}).status_code == 200


@pytest.mark.parametrize("own_agent", [False, True])
@pytest.mark.parametrize("options", [{"codebaseMap": "none"}, {"codebaseMap": "builtin"}])
def test_a_version_exports_the_same_zip_as_the_current_export(client, tmp_path, own_agent, options):  # noqa: F811
    _, project = _setup(client, tmp_path, own_agent)
    spec = project["state"]["spec"]
    _edit(client, project["id"], options={**spec["options"], **options}, targets=["claude-code", "hermes"])
    assert _version(client, project).json()["number"] == 1
    direct = _zip(client.post("/api/export", json={"spec": _open(client, project["id"])["state"]["spec"]}))
    assert _export(client, project, 1) == direct


def test_an_old_version_stays_as_it_was(client, tmp_path):  # noqa: F811
    root, project = _setup(client, tmp_path)
    before = _files(root)
    first = _version(client, project, note="  claude only  ").json()
    assert first == {**first, "number": 1, "note": "claude only", "reason": "manual", "created": True, "exportable": True}
    old = _export(client, project, 1)
    _edit(client, project["id"], targets=["hermes"])
    assert _version(client, project).json()["number"] == 2
    assert _export(client, project, 1) == old
    assert "AGENTS.md" in _export(client, project, 2)
    assert _files(root) == before, "the project is never written"


def test_the_same_work_is_not_kept_twice_and_numbers_are_not_reused(client, tmp_path):  # noqa: F811
    _, project = _setup(client, tmp_path)
    assert _version(client, project).json()["created"]
    again = _version(client, project, reason="export").json()
    assert (again["number"], again["created"]) == (1, False)
    _edit(client, project["id"], team={"size": 9})
    assert _version(client, project).json()["number"] == 2
    assert client.delete(f"/api/projects/{project['id']}/versions/2").status_code == 200
    assert _version(client, project).json()["number"] == 3
    listed = client.get(f"/api/projects/{project['id']}/versions").json()["versions"]
    assert [v["number"] for v in listed] == [3, 1]
    assert client.post(f"/api/projects/{project['id']}/versions/2/export").status_code == 404


def test_work_done_in_the_context_file_after_the_version_is_not_lost(client, tmp_path):  # noqa: F811
    root, project = _setup(client, tmp_path, own_agent=True)
    spec = project["state"]["spec"]
    _edit(client, project["id"], options={**spec["options"], "codebaseMap": "builtin"})
    _version(client, project)
    (root / "CLAUDE.md").write_text("# mine\n\nAdded later.\n")
    merged = _export(client, project, 1)[".claude/_merge/CLAUDE.md"]
    assert "Added later." in merged and "codebase-map.md" in merged


def test_clashes_are_judged_against_the_project_at_export_time(client, tmp_path):  # noqa: F811
    root, project = _setup(client, tmp_path)
    _version(client, project)
    assert "CLAUDE.md" in _export(client, project, 1)
    (root / "CLAUDE.md").write_text("# written since\n")
    later = _export(client, project, 1)
    assert "CLAUDE.md" not in later and ".claude/_merge/CLAUDE.md" in later
    shown = client.get(f"/api/projects/{project['id']}/versions/1").json()
    assert shown["conflicts"] == ["CLAUDE.md"] and {f["path"] for f in shown["files"]} == set(later)


def test_opening_a_version_brings_its_work_back_on_the_current_scan(client, tmp_path):  # noqa: F811
    root, project = _setup(client, tmp_path, own_agent=True)
    _edit(client, project["id"], team={"size": 8})
    _version(client, project)
    _edit(client, project["id"], team={"size": 2})
    (root / ".claude" / "agents" / "helper.md").write_text("---\nname: helper\ndescription: helps more\n---\nHelp.\n")
    (root / ".claude" / "agents" / "second.md").write_text("---\nname: second\ndescription: two\n---\nTwo.\n")
    assert client.post(f"/api/projects/{project['id']}/rescan").status_code == 200

    res = client.post(f"/api/projects/{project['id']}/versions/1/open").json()
    spec = res["project"]["state"]["spec"]
    assert spec["team"] == {"size": 8}
    assert sorted(i["name"] for i in spec["existingToolkit"] if i["kind"] == "agent") == ["helper", "second"]
    assert res["changedFiles"] == [".claude/agents/helper.md"]


def test_a_draft_that_cannot_be_built_is_still_kept_before_it_is_thrown_away(client, tmp_path):  # noqa: F811
    _, project = _setup(client, tmp_path)
    broken = {**project["state"]["spec"], "targets": ["copilot"]}
    assert _version(client, project, spec=broken).status_code >= 400
    kept = _version(client, project, reason="before-reset", spec=broken).json()
    assert kept["created"] and not kept["exportable"]
    assert client.post(f"/api/projects/{project['id']}/versions/{kept['number']}/export").status_code == 422
    assert client.post(f"/api/projects/{project['id']}/versions/{kept['number']}/open").status_code == 200


def test_a_version_needs_the_current_draft_of_its_own_project(client, tmp_path):  # noqa: F811
    _, project = _setup(client, tmp_path)
    assert _version(client, project, revision=5).status_code == 409
    spec = project["state"]["spec"]
    assert _version(client, project, spec={**spec, "project": {**spec["project"], "path": "/tmp"}}).status_code == 422
    assert client.get(f"/api/projects/{project['id']}/versions").json()["versions"] == []


def test_the_hash_is_the_one_a_benchmark_run_records(client, tmp_path):  # noqa: F811
    _, project = _setup(client, tmp_path)
    _version(client, project)
    preview = client.post("/api/preview", json={"spec": project["state"]["spec"]}).json()
    shipped = {f["path"]: f["content"] for f in preview["files"] if f["shipped"]}
    assert store.get_version(project["id"], 1).toolkit_hash == sandbox.hash_toolkit(sandbox.content_shas(shipped))


def test_version_data_is_private_and_goes_with_the_project(client, tmp_path):  # noqa: F811
    _, project = _setup(client, tmp_path, own_agent=True)
    _version(client, project)
    folder = store.home() / "data_source" / project["id"]
    assert (folder / "v1" / "project" / ".claude" / "agents" / "helper.md").is_file()
    for path in (folder / "v1").rglob("*"):
        assert stat.S_IMODE(path.stat().st_mode) == (0o700 if path.is_dir() else 0o600), path
    assert not list(folder.glob(".new-*"))
    assert client.delete(f"/api/projects/{project['id']}").status_code == 200
    assert not folder.exists()
    with pytest.raises(store.NotFound):
        store.get_version(project["id"], 1)


def test_listing_projects_with_their_latest_version_is_one_query(client, tmp_path):  # noqa: F811
    for name in ("one", "two", "three"):
        project = _open(client, _add(client, _project(tmp_path, name))["id"])
        _version(client, project)
    queries: list[str] = []

    def listener(*args):
        queries.append(args[2])

    engine = store._engine(store.home() / "tailorkit.db")
    event.listen(engine, "before_cursor_execute", listener)
    try:
        listed = client.get("/api/projects").json()["projects"]
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    assert [p["latestVersion"] for p in listed] == [1, 1, 1] and len(queries) == 1, queries


def test_data_from_before_versions_is_upgraded_in_place(client, tmp_path):  # noqa: F811
    _, project = _setup(client, tmp_path)
    engine = store._engine(store.home() / "tailorkit.db")
    for table in (store.Version.__table__, store.VersionCounter.__table__):
        table.drop(engine)
    with Session(engine) as session, session.begin():
        session.get(store.SchemaInfo, 1).version = 1
    store._engine.cache_clear()   # as after a restart with the new Tailorkit
    assert client.get("/api/projects").json()["projects"][0]["latestVersion"] is None
    assert _version(client, project).json()["number"] == 1
    with Session(store._engine(store.home() / "tailorkit.db")) as session:
        assert session.get(store.SchemaInfo, 1).version == store.SCHEMA


def test_a_file_deleted_since_the_version_does_not_clash(client, tmp_path):  # noqa: F811
    root = _project(tmp_path)
    own = ".claude/agents/helper.md"
    (root / ".claude" / "agents").mkdir(parents=True)
    (root / own).write_text("---\nname: helper\ndescription: helps\ntools: Read\n---\nHelp.\n")
    project = _open(client, _add(client, root)["id"])
    # a server granted to the agent changes it, so that it goes in the zip
    _edit(client, project["id"], mcpServers=[{"name": "gh", "config": {"command": "gh-mcp"}, "agents": ["helper"]}])
    _version(client, project)
    assert f".claude/_merge/{own.removeprefix('.claude/')}" in _export(client, project, 1)
    (root / own).unlink()
    later = _export(client, project, 1)
    assert "mcp__gh__*" in later[own] and not any(p.startswith(".claude/_merge/agents/") for p in later)

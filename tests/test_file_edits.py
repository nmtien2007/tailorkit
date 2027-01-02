"""Context files the user rewrites in the Preview must reach the zip, the versions, and keep the locked rules."""
from __future__ import annotations

import io
import zipfile

import pytest
from fastapi.testclient import TestClient

from tailorkit.api import create_app
from tailorkit.bundle import build_toolkit, export_zip
from tailorkit.scanner import scan_project
from tailorkit.spec import SpecError, build_spec, check_spec


def _spec(root, **over):
    (root / "app.py").write_text("x = 1\n", encoding="utf-8")
    return {**build_spec(scan_project(str(root)), str(root)), **over}


def _file(toolkit, path):
    return next(f for f in toolkit.result.files if f.path == path)


def _zipped(toolkit, path):
    with zipfile.ZipFile(io.BytesIO(export_zip(toolkit))) as z:
        return z.read(path).decode()


def _codes(toolkit):
    return {i.code for i in toolkit.issues}


def test_edited_files_are_exported_as_written(tmp_path):
    plain = build_toolkit(_spec(tmp_path))
    edits = {p: {"text": _file(plain, p).content + "Mine: .claude/tools stays\n", "base": _file(plain, p).content}
             for p in ("CLAUDE.md", "docs/ai/architecture.md")}
    built = build_toolkit(_spec(tmp_path, fileEdits=edits))
    for path, edit in edits.items():
        assert _zipped(built, path) == edit["text"]
        assert _file(built, path).suggested == edit["base"]
    assert not _codes(built) & {"edit-outdated", "locked-restored", "edit-not-applied"}


def test_removed_locked_rules_are_put_back(tmp_path):
    base = _file(build_toolkit(_spec(tmp_path)), "CLAUDE.md").content
    built = build_toolkit(_spec(tmp_path, fileEdits={"CLAUDE.md": {"text": "# Only this\n", "base": base}}))
    text = _zipped(built, "CLAUDE.md")
    assert text.startswith("# Only this\n") and "## Safety rules" in text and text.count("locked:start") == 1
    assert "locked-restored" in _codes(built) and not built.blocked


def test_an_edit_of_an_older_suggestion_is_reported(tmp_path):
    built = build_toolkit(_spec(tmp_path, fileEdits={"CLAUDE.md": {"text": "# Mine\n", "base": "# Older\n"}}))
    assert "edit-outdated" in _codes(built) and _zipped(built, "CLAUDE.md").startswith("# Mine\n")


def test_hermes_context_file_can_be_edited(tmp_path):
    built = build_toolkit(_spec(tmp_path, targets=["hermes"], fileEdits={"AGENTS.md": {"text": "# Mine\n", "base": ""}}))
    assert _zipped(built, "AGENTS.md").startswith("# Mine\n")


def test_only_context_files_can_be_edited(tmp_path):
    with pytest.raises(SpecError):
        check_spec(_spec(tmp_path, fileEdits={"../outside.md": {"text": "x", "base": ""}}))


def test_a_saved_version_keeps_the_edit(tmp_path, monkeypatch):
    monkeypatch.setenv("TAILORKIT_HOME", str(tmp_path / "home"))
    project = tmp_path / "p"
    project.mkdir()
    (project / "app.py").write_text("x = 1\n", encoding="utf-8")
    client = TestClient(create_app(), base_url="http://127.0.0.1")
    pid = client.post("/api/projects", json={"path": str(project)}).json()["id"]
    state = client.get(f"/api/projects/{pid}").json()
    spec = {**state["state"]["spec"], "fileEdits": {"CLAUDE.md": {"text": "# Kept\n", "base": ""}}}
    made = client.post(f"/api/projects/{pid}/versions",
                       json={"reason": "manual", "revision": state["revision"], "spec": spec}).json()
    data = client.post(f"/api/projects/{pid}/versions/{made['number']}/export").content
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert z.read("CLAUDE.md").decode().startswith("# Kept\n")

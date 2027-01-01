"""A project's own CLAUDE.md / AGENTS.md is extended, never replaced."""
from __future__ import annotations

import io
import zipfile

from tailorkit.bundle import build_toolkit, export_zip
from tailorkit.scanner import scan_project
from tailorkit.spec import build_spec

OWN = "# My notes\n\nRun `make test` before you commit.\n"


def _project(root, context=OWN, name="CLAUDE.md"):
    (root / "app.py").write_text("x = 1\n", encoding="utf-8")
    (root / "Makefile").write_text("test:\n\techo\nrun:\n\techo\n", encoding="utf-8")
    (root / name).write_text(context, encoding="utf-8")


def _build(root, **options):
    return build_toolkit({**build_spec(scan_project(str(root)), str(root)), **options})


def _zipped(toolkit, path):
    with zipfile.ZipFile(io.BytesIO(export_zip(toolkit))) as z:
        return z.read(path).decode() if path in z.namelist() else None


def test_own_file_is_kept_and_only_what_it_lacks_is_added(tmp_path):
    _project(tmp_path)
    text = _zipped(_build(tmp_path), ".claude/_merge/CLAUDE.md")
    assert text.startswith(OWN)
    added = text[len(OWN):]
    assert "`make run`" in added and "`make test`" not in added   # their file already says how to test
    assert "@docs/ai/architecture.md" in added and "## Safety rules" in added
    assert "Suggested defaults" not in added and "Not specified" not in added
    assert (tmp_path / "CLAUDE.md").read_text() == OWN


def test_exporting_again_after_merging_adds_nothing_twice(tmp_path):
    _project(tmp_path)
    merged = _zipped(_build(tmp_path), ".claude/_merge/CLAUDE.md")
    (tmp_path / "CLAUDE.md").write_text(merged + "\nMore of mine.\n", encoding="utf-8")
    again = _zipped(_build(tmp_path), ".claude/_merge/CLAUDE.md")
    assert again.count("tailorkit:start") == 1 and again.count("## Safety rules") == 1 and "More of mine." in again
    (tmp_path / "CLAUDE.md").write_text(again, encoding="utf-8")
    assert _zipped(_build(tmp_path), ".claude/_merge/CLAUDE.md") is None   # nothing left to change


def test_the_map_and_the_users_edit_reach_the_combined_file(tmp_path):
    _project(tmp_path)
    options = {"orchestrator": "auto", "codebaseMap": "builtin"}
    combined = _zipped(_build(tmp_path, options=options), ".claude/_merge/CLAUDE.md")
    assert combined.startswith(OWN) and "refresh.py" in combined
    edit = {"CLAUDE.md": {"text": combined + "Typed in Preview.\n", "base": combined}}
    built = _build(tmp_path, options=options, fileEdits=edit)
    assert _zipped(built, ".claude/_merge/CLAUDE.md").endswith("Typed in Preview.\n")
    assert "edit-outdated" not in {i.code for i in built.issues}


def test_agents_md_keeps_the_roles(tmp_path):
    _project(tmp_path, name="AGENTS.md")
    text = _zipped(_build(tmp_path, targets=["hermes"]), "_merge/AGENTS.md")
    assert text.startswith(OWN) and "## Roles" in text and "delegate_task" in text


def test_a_file_with_a_secret_is_not_copied(tmp_path):
    _project(tmp_path, context="# Mine\nAKIAABCDEFGHIJKLMNOP\n")
    built = _build(tmp_path)
    assert "context-not-combined" in {i.code for i in built.issues}
    assert "AKIA" not in _zipped(built, ".claude/_merge/CLAUDE.md")
    assert "AKIA" not in _zipped(built, ".claude/MERGE-REPORT.md")   # the diff must not carry it either

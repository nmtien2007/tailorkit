"""With a codebase map, the export carries the re-scan script and hooks that run it without anyone asking."""
from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import zipfile

from fastapi.testclient import TestClient

from tailorkit.api import create_app
from tailorkit.bundle import build_toolkit, export_zip
from tailorkit.scanner import scan_project
from tailorkit.spec import build_spec

SETTINGS = ".claude/settings.json"


def _build(root, **over):
    (root / "app.py").write_text("def a():\n    pass\n", encoding="utf-8")
    options = {"orchestrator": "auto", "codebaseMap": "builtin"}
    return build_toolkit({**build_spec(scan_project(str(root)), str(root), options=options), **over})


def _extract(toolkit, root):
    with zipfile.ZipFile(io.BytesIO(export_zip(toolkit))) as z:
        z.extractall(root)


def _run_hooks(root, event):
    settings = json.loads((root / SETTINGS).read_text())
    command = settings["hooks"][event][0]["hooks"][0]["command"]
    env = dict(os.environ, CLAUDE_PROJECT_DIR=str(root), PATH=os.path.dirname(sys.executable) + os.pathsep + os.environ["PATH"])
    return subprocess.run(["sh", "-c", command], env=env, cwd=root, input=json.dumps({"hook_event_name": event}),
                          capture_output=True, text=True, timeout=120)


def test_every_event_refreshes_the_map_silently(tmp_path):
    _extract(_build(tmp_path), tmp_path)
    for i, event in enumerate(("SessionStart", "UserPromptSubmit", "Stop")):
        (tmp_path / f"added_{i}.py").write_text(f"def added_{i}():\n    pass\n", encoding="utf-8")
        done = _run_hooks(tmp_path, event)
        assert (done.returncode, done.stdout) == (0, ""), done.stderr
        assert f"Files parsed: {i + 2} " in (tmp_path / "code_graph/codebase-map.md").read_text()


def test_a_broken_script_is_reported_and_never_blocks(tmp_path):
    _extract(_build(tmp_path), tmp_path)
    (tmp_path / ".claude/tools/codemap/refresh.py").write_text("raise SystemExit(2)\n", encoding="utf-8")
    done = _run_hooks(tmp_path, "UserPromptSubmit")
    assert done.returncode == 0 and "NOT refreshed" in json.loads(done.stdout)["systemMessage"]


def test_the_users_own_hooks_are_kept(tmp_path):
    hook = {"name": "mine", "event": "Stop", "handler": {"type": "command", "command": "echo mine"}, "status": "active"}
    built = _build(tmp_path, hooks=[hook])
    commands = [h["command"] for group in json.loads(built.zip_files[SETTINGS])["hooks"]["Stop"] for h in group["hooks"]]
    assert "echo mine" in commands and any("refresh.py" in c for c in commands)


def test_existing_settings_are_left_alone_and_the_user_is_told(tmp_path):
    (tmp_path / ".claude").mkdir()
    (tmp_path / SETTINGS).write_text("{}", encoding="utf-8")
    built = _build(tmp_path)
    assert ".claude/_merge/settings.json" in built.zip_files and SETTINGS not in built.zip_files
    assert "map-refresh-inactive" in {i.code for i in built.issues}
    assert "until you merge" in built.zip_files[".claude/README-INSTALL.md"]


def test_no_hooks_without_a_map(tmp_path):
    built = _build(tmp_path, options={"orchestrator": "auto", "codebaseMap": "none"})
    assert SETTINGS not in built.zip_files


def test_the_studio_is_told_about_the_refresh_hooks(tmp_path):
    (tmp_path / "app.py").write_text("x = 1\n", encoding="utf-8")
    client = TestClient(create_app(), base_url="http://127.0.0.1")
    for choice, events in (("builtin", ["SessionStart", "UserPromptSubmit", "Stop"]), ("none", [])):
        spec = build_spec(scan_project(str(tmp_path)), str(tmp_path), options={"orchestrator": "auto", "codebaseMap": choice})
        hooks = client.post("/api/preview", json={"spec": spec}).json()["hooks"]
        assert [h["event"] for h in hooks] == events and all(h["builtin"] for h in hooks)

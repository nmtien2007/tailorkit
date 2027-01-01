import re
import zipfile
from io import BytesIO

from tailorkit.bundle import CODEMAP_PATH, build_toolkit, export_zip
from tailorkit.scanner import scan_project
from tailorkit.spec import build_spec


def _toolkit(project, mode):
    spec = build_spec(scan_project(project), str(project), options={"codebaseMap": mode})
    return build_toolkit(spec)


def _project(tmp_path):
    tmp_path.mkdir(exist_ok=True)
    (tmp_path / "app.py").write_text("from lib import helper\n\ndef main():\n    return helper()\n")
    (tmp_path / "lib.py").write_text("def helper():\n    return 1\n")
    return tmp_path


def test_builtin_map_is_exported(tmp_path):
    tk = _toolkit(_project(tmp_path), "builtin")
    names = zipfile.ZipFile(BytesIO(export_zip(tk))).namelist()
    assert CODEMAP_PATH in names
    assert any(f["path"] == CODEMAP_PATH for f in tk.manifest["files"])
    assert not any("not implemented" in w for w in tk.result.warnings)


def test_no_map_by_default(tmp_path):
    tk = _toolkit(_project(tmp_path), "none")
    assert CODEMAP_PATH not in tk.zip_files


def _extract(tk, dest):
    zipfile.ZipFile(BytesIO(export_zip(tk))).extractall(dest)


def test_refresh_script_ships_and_is_standalone(tmp_path):
    project = _project(tmp_path / "p")
    tk = _toolkit(project, "builtin")
    assert not [i for i in tk.issues if i.level == "error"]
    names = set(tk.zip_files)
    assert {".claude/tools/codemap/refresh.py", ".claude/tools/codemap/requirements.txt", ".claude/tools/codemap/tailorkit_map/codemap/builder.py",
            ".claude/tools/codemap/tailorkit_map/codemap/queries/python.scm"} <= names
    assert not any(re.search(r"\b(from|import) tailorkit\b", t) for p, t in tk.zip_files.items() if p.startswith(".claude/tools/"))
    assert not any(f.path.startswith(".claude/tools/") for f in tk.result.files)  # tooling is not agent context or preview content


def test_refresh_script_detects_and_fixes_drift(tmp_path):
    import subprocess
    import sys

    project = _project(tmp_path / "p")
    _extract(_toolkit(project, "builtin"), project)
    run = lambda *a: subprocess.run([sys.executable, ".claude/tools/codemap/refresh.py", *a], cwd=project, capture_output=True, text=True)  # noqa: E731
    assert run("--check").returncode == 0  # the shipped tool itself is not mapped
    (project / "extra.py").write_text("def more():\n    return 2\n")
    (project / "app.py").write_text("from lib import helper\nfrom extra import more\n\ndef main():\n    return helper() + more()\n")
    assert run("--check").returncode == 1
    assert run().returncode == 0
    assert run("--check").returncode == 0
    assert "extra.py" in (project / "code_graph/codebase-map.md").read_text()


def test_refresh_script_lists_related_files(tmp_path):
    import subprocess
    import sys

    project = _project(tmp_path / "p")
    _extract(_toolkit(project, "builtin"), project)
    run = lambda *a: subprocess.run([sys.executable, ".claude/tools/codemap/refresh.py", *a], cwd=project, capture_output=True, text=True)  # noqa: E731
    before = (project / "code_graph/codebase-map.md").read_text()
    found = run("--related", "./lib.py")
    assert found.returncode == 0, found.stderr
    assert "imported by (1):\n  app.py" in found.stdout and "imports: none" in found.stdout
    assert run("--related", "missing.py").returncode == 2
    assert (project / "code_graph/codebase-map.md").read_text() == before


def test_refresh_script_suggests_project_files_only(tmp_path):
    import subprocess
    import sys

    project = _project(tmp_path / "p")
    _extract(_toolkit(project, "builtin"), project)
    run = subprocess.run([sys.executable, ".claude/tools/codemap/refresh.py", "--suggest", "helper map"], cwd=project,
                         capture_output=True, text=True)
    assert run.returncode == 0, run.stderr
    assert "lib.py" in run.stdout
    assert not any(line.startswith((".claude/", "code_graph/", "docs/ai/")) for line in run.stdout.splitlines())


def test_refresh_script_prints_any_alphabet_and_never_writes_on_empty_words(tmp_path):
    import os
    import subprocess
    import sys

    project = _project(tmp_path / "p")
    _extract(_toolkit(project, "builtin"), project)
    (project / "thưởng.py").write_text("def refund():\n    pass\n", encoding="utf-8")
    before = (project / "code_graph/codebase-map.md").read_text(encoding="utf-8")
    run = lambda *a: subprocess.run([sys.executable, ".claude/tools/codemap/refresh.py", *a], cwd=project, capture_output=True,  # noqa: E731
                                    encoding="utf-8", env={**os.environ, "PYTHONIOENCODING": "cp1252"})
    found = run("--suggest", "refund")
    assert found.returncode == 0, found.stderr
    assert "thưởng.py" in found.stdout
    assert run("--suggest", "").returncode == 0
    assert run("--related", "").returncode == 2
    assert (project / "code_graph/codebase-map.md").read_text(encoding="utf-8") == before


def test_refresh_script_ignores_the_commit_line(tmp_path):
    import subprocess
    import sys

    project = _project(tmp_path / "p")
    head = project / ".git" / "HEAD"
    head.parent.mkdir()
    head.write_text("1" * 40, encoding="utf-8")
    _extract(_toolkit(project, "builtin"), project)
    path = project / "code_graph" / "codebase-map.md"
    before = path.read_text(encoding="utf-8")
    assert "at commit 1111111111" in before
    head.write_text("2" * 40, encoding="utf-8")
    run = lambda *a: subprocess.run([sys.executable, ".claude/tools/codemap/refresh.py", *a], cwd=project, capture_output=True, text=True)  # noqa: E731
    assert run("--check").returncode == 0
    assert run().returncode == 0
    assert path.read_text(encoding="utf-8") == before


def test_context_files_tell_the_agent_to_refresh(tmp_path):
    project = _project(tmp_path / "p")
    claude = _toolkit(project, "builtin").zip_files["CLAUDE.md"]
    assert "python .claude/tools/codemap/refresh.py" in claude
    assert "python .claude/tools/codemap/refresh.py" not in _toolkit(project, "none").zip_files["CLAUDE.md"]


def test_only_context_and_docs_are_outside_dot_claude(tmp_path):
    project = tmp_path / "p"
    project.mkdir()
    (project / "app.py").write_text("def main():\n    pass\n")
    (project / "CLAUDE.md").write_text("# mine\n")  # a clash, so the merge files are in the zip too
    names = set(_toolkit(project, "builtin").zip_files)
    assert not {n for n in names if not n.startswith((".claude/", "docs/ai/", "code_graph/"))}
    assert "code_graph/codebase-map.md" in names
    assert ".claude/_merge/CLAUDE.md" in names


def test_hermes_only_export_creates_no_dot_claude(tmp_path):
    import subprocess
    import sys

    project = _project(tmp_path / "p")
    spec = build_spec(scan_project(project), str(project), targets=["hermes"], options={"codebaseMap": "builtin"})
    tk = build_toolkit(spec)
    assert not [i for i in tk.issues if i.level == "error"]
    assert not any(p.startswith(".claude/") or ".claude/" in t for p, t in tk.zip_files.items() if not p.startswith("tools/"))
    _extract(tk, project)
    run = subprocess.run([sys.executable, "tools/codemap/refresh.py", "--check"], cwd=project, capture_output=True, text=True)
    assert run.returncode == 0, run.stdout + run.stderr


def test_every_export_holds_the_whole_script(tmp_path):
    project = _project(tmp_path / "p")
    first = _toolkit(project, "builtin")
    _extract(first, project)
    script = project / ".claude/tools/codemap/refresh.py"
    script.write_text(script.read_text() + "# an older release\n")
    again = _toolkit(project, "builtin")
    assert set(again.tool_files) == set(first.tool_files)
    assert set(again.tool_files) <= set(zipfile.ZipFile(BytesIO(export_zip(again))).namelist())

    script.write_text("print('mine')\n")
    own = _toolkit(project, "builtin")
    assert not own.tool_files
    assert any("your own file" in w for w in own.result.warnings)

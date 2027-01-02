"""What a user reads first in a generated toolkit: commands, modules, conventions, and no references that lead nowhere."""
from __future__ import annotations

import zipfile

from tailorkit import cli
from tailorkit.library import load_library
from tailorkit.scanner import scan_project


def _write(root, files):
    for rel, text in files.items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


def _mixed_project(root):
    _write(root, {
        "pyproject.toml": '[project]\nname = "x"\nversion = "1"\ndependencies = ["ruff", "pytest"]\n',
        "Makefile": "run:\n\techo\nlint:\n\techo\n",
        "src/x/app.py": "def f() -> int:\n    return 1\n" * 20,
        "web/package.json": '{"name": "web"}',
        "web/src/main.ts": "export const a = 1;\n" * 30,
        "examples/demo/package.json": "{}",
    })


def test_makefile_targets_outrank_guessed_commands(tmp_path):
    _mixed_project(tmp_path)
    commands = scan_project(str(tmp_path)).facts["commands"]
    assert commands["run"] == "make run"
    assert commands["lint"] == "make lint"   # not the bare `ruff check .` implied by the dependency
    assert commands["test"] == "pytest"      # no target, so the dependency is the evidence


def test_top_level_package_next_to_src_is_a_module(tmp_path):
    _mixed_project(tmp_path)
    assert [m["path"] for m in scan_project(str(tmp_path)).facts["modules"]] == ["src/x", "web"]


def test_build_with_codebase_map_lists_both_stacks(tmp_path):
    project, out = tmp_path / "p", tmp_path / "t.zip"
    _mixed_project(project)
    assert cli.main(["build", str(project), "--codebase-map", "-o", str(out)]) == 0
    with zipfile.ZipFile(out) as z:
        assert {"code_graph/codebase-map.md", ".claude/tools/codemap/refresh.py"} <= set(z.namelist())
        context = z.read("CLAUDE.md").decode()
    assert "- Python: " in context and "- TypeScript/JavaScript: " in context


def test_only_agents_refer_to_core_rules():
    """Agent files carry the core rules with them; every other file is read without them, so a name leads nowhere."""
    for template in load_library().all():
        if template.kind != "agent" and not template.id.startswith("core/"):
            assert "core/report-format" not in template.body and "core/escalation" not in template.body, template.id


def test_makefile_target_that_can_no_longer_run_is_ignored(tmp_path):
    _write(tmp_path, {"requirements.txt": "pytest\n", "Makefile": "test:\n\t$(PYTHON) setup.py test\nbuild:\n\techo\n"})
    commands = scan_project(str(tmp_path)).facts["commands"]
    assert commands["test"] == "pytest" and commands["build"] == "make build"


def _facts(root, files):
    _write(root, files)
    return scan_project(str(root)).facts


def test_test_layout_is_read_from_the_files(tmp_path):
    tests = _facts(tmp_path, {
        "pkg/app.py": "x = 1\n", "t/unit/test_app.py": "", "t/integration/test_db.py": "", "t/unit/conftest.py": "",
        "examples/demo/tests/test_demo.py": "",
    })["tests"]
    assert tests["dirs"] == ["t"] and tests["namePatterns"] == ["test_*.py"]


def test_tests_next_to_the_code_name_no_folder(tmp_path):
    tests = _facts(tmp_path, {"src/a.ts": "", "src/a.test.ts": "", "src/b.ts": "", "src/b.test.ts": ""})["tests"]
    assert "dirs" not in tests and tests["namePatterns"] == ["*.test.ts"]


def test_tester_scope_and_conventions_follow_the_project(tmp_path):
    project, out = tmp_path / "p", tmp_path / "t.zip"
    _write(project, {"pyproject.toml": '[project]\nname = "x"\nversion = "1"\ndependencies = ["pytest"]\n',
                     "pkg/app.py": "x = 1\n", "t/unit/test_app.py": "def test_x():\n    pass\n"})
    assert cli.main(["build", str(project), "-o", str(out)]) == 0
    with zipfile.ZipFile(out) as z:
        context, tester = z.read("CLAUDE.md").decode(), z.read(".claude/agents/tester.md").decode()
    assert "`t/**`" in tester and "`tests/**`" not in tester
    read, suggested = context.split("Suggested defaults, not read from your code")
    assert "Tests live in `t/`, named `test_*.py`." in read and "Type hints" in suggested

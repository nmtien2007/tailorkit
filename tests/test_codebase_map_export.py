import zipfile
from io import BytesIO

from tailorkit.bundle import CODEMAP_PATH, build_toolkit, export_zip
from tailorkit.spec import build_spec
from tailorkit.scanner import scan_project


def _toolkit(project, mode):
    spec = build_spec(scan_project(project), str(project), options={"codebaseMap": mode})
    return build_toolkit(spec)


def _project(tmp_path):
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

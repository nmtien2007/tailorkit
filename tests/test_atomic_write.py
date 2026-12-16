import zipfile

import pytest

from tailorkit.bundle import ExportBlocked, write_zip_atomic
from tailorkit.validator import Issue


def _zip_bytes(tmp_path):
    p = tmp_path / "src.zip"
    with zipfile.ZipFile(p, "w") as z:
        z.writestr("a.txt", "hi")
    return p.read_bytes()


def test_atomic_write_replaces_target(tmp_path):
    out = tmp_path / "out.zip"
    out.write_bytes(b"old")
    write_zip_atomic(_zip_bytes(tmp_path), out)
    assert zipfile.ZipFile(out).namelist() == ["a.txt"]
    assert [p.name for p in tmp_path.iterdir() if p.suffix == ".tmp"] == []


def test_bad_zip_keeps_last_known_good(tmp_path):
    out = tmp_path / "out.zip"
    out.write_bytes(b"old")
    with pytest.raises(zipfile.BadZipFile):
        write_zip_atomic(b"not a zip", out)
    assert out.read_bytes() == b"old"
    assert [p.name for p in tmp_path.iterdir() if p.suffix == ".tmp"] == []


def test_issue_to_dict_has_fix_hint():
    assert "fix" in Issue("error", "frontmatter", "x", "m").to_dict()
    assert "fix" not in Issue("error", "unknown-code", "x", "m").to_dict()

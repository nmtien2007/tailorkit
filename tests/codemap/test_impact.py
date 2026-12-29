import shutil
import subprocess

import pytest

from tailorkit.codemap.impact import suggest, tokens


def test_tokens_split_identifiers_and_keep_any_alphabet():
    assert tokens("cancelOrders_v2 HTTPServer") == ["cancel", "order", "v", "2", "http", "server"]
    assert tokens("trừ điểm thưởng") == ["trừ", "điểm", "thưởng"]


@pytest.mark.skipif(shutil.which("git") is None, reason="git is not installed")
def test_finds_files_by_content_and_by_commit_message(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    root = tmp_path / "project"
    root.mkdir()

    def git(*args):
        subprocess.run(["git", "-C", str(root), "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
                       check=True, capture_output=True)

    git("init", "-q")
    for name, body, message in (("wallet.py", "def redeem():\n    pass\n", "trừ điểm thưởng"),
                                ("checkout.py", "def pay():\n    pass  # loyalty credit\n", "initial checkout"),
                                ("other.py", "def noop():\n    pass\n", "chore")):
        (root / name).write_text(body, encoding="utf-8")
        git("add", name)
        git("commit", "-qm", message)

    assert [s.file for s in suggest(str(root), "điểm thưởng")] == ["wallet.py"]
    assert [s.file for s in suggest(str(root), "loyalty")] == ["checkout.py"]

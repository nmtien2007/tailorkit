import shutil
import subprocess

import pytest

from tailorkit.codemap.impact import commits, mentions, suggest, tokens
from tailorkit.scanner.safefs import SafeRoot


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


def _write(root, files):
    for name, body in files.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(body, encoding="utf-8")


def test_like_finds_the_name_inside_identifiers_only_at_word_boundaries(tmp_path):
    files = {"a.py": "class KafkaProducer: pass\n", "b.py": "def useKafka(): pass\n", "c.py": "URL = KAFKA_URL\n",
             "d.py": "import django\n", "e.py": "class GoParser: pass\n", "f.py": "client = GitHubClient()\n"}
    _write(tmp_path, files)

    def found(like):
        return sorted(rel for rel, _ in mentions(SafeRoot(tmp_path), list(files), like))

    assert found("kafka") == ["a.py", "b.py", "c.py"]
    assert found("go") == ["e.py"]
    assert found("github") == found("GitHub") == ["f.py"]


def test_suggestions_leave_out_installed_toolkit_files(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    root = tmp_path / "project"
    _write(root, {"pay.py": "def refund(): pass\n", ".claude/hooks/refund.py": "from pay import refund\n"})

    assert [s.file for s in suggest(str(root), "refund")] == ["pay.py"]


@pytest.mark.skipif(shutil.which("git") is None, reason="git is not installed")
def test_commit_messages_are_read_as_utf8_whatever_the_locale(tmp_path, monkeypatch):
    real_run = subprocess.run
    seen = {}

    def run(cmd, **kwargs):
        seen.update(kwargs)
        return real_run(cmd, **kwargs)

    monkeypatch.setattr(subprocess, "run", run)
    commits(str(tmp_path))
    assert seen["encoding"] == "utf-8"

"""The bundled example project ("Try with an example").

The wizard and the benchmark work on a copy in the user's cache, so nothing is written into the installed package."""
from __future__ import annotations

import os
import shutil
from pathlib import Path

PACKAGE_DIR = Path(__file__).parent
SOURCE = PACKAGE_DIR / "sample_project"
QUESTIONS = PACKAGE_DIR / "sample_questions.json"   # outside SOURCE: the answers must not be part of the project


def path() -> Path:
    base = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    return (base / "tailorkit" / "example" / SOURCE.name).resolve()


def prepare() -> Path:
    """Create or refresh the copy. Questions the user edited and earlier benchmark runs are kept."""
    target = path()
    shutil.copytree(SOURCE, target, dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__"))
    questions = target / ".tailorkit" / "benchmark" / "sets" / "default.json"
    if not questions.exists():
        questions.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(QUESTIONS, questions)
        (questions.parent.parent / ".gitignore").write_text("runs/\n", "utf-8")
    return target

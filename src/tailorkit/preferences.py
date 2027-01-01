"""/api/settings: the user's defaults, what is stored on this machine, and a backup of it."""
from __future__ import annotations

import io
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Body
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from . import __version__, store
from .codemap.builder import default_cache_dir

router = APIRouter(prefix="/api/settings")

Model = Literal["haiku", "sonnet", "opus"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Bench(Strict):
    model: Model = "sonnet"
    judgeModel: Model = "haiku"
    repeats: Literal[1, 3, 5] = 3
    costCap: float = Field(20, gt=0, le=10_000)
    threshold: float = Field(90, ge=0, le=100)


class Settings(Strict):
    bench: Bench = Bench()
    agentModel: Literal["", "haiku", "sonnet", "opus"] = ""   # "": the session's model
    coreRules: bool = True
    autoSave: bool = True
    monthlyBudget: float = Field(0, ge=0, le=100_000)   # benchmark spending to warn about; 0: no warning
    editorFontSize: int = Field(13, ge=11, le=22)


def current() -> Settings:
    try:
        return Settings.model_validate_json(store.read_settings() or "{}")
    except ValidationError:   # written by another version: the defaults are safer than a broken page
        return Settings()


def _size(folder: Path) -> int:
    return sum(p.stat().st_size for p in folder.rglob("*") if p.is_file() and not p.is_symlink()) if folder.is_dir() else 0


def _claude() -> str | None:
    """The version of the Claude Code command that benchmarks use, or None."""
    if not (command := shutil.which("claude")):
        return None
    try:
        done = subprocess.run([command, "--version"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.stdout.strip() or None


@router.get("")
def show():
    home = store.home()
    database = home / "tailorkit.db"
    return {"settings": current().model_dump(), "claude": _claude(), "version": __version__,
            "storage": {"database": str(database), "databaseBytes": database.stat().st_size if database.is_file() else 0,
                        "dataBytes": _size(home), "cache": str(default_cache_dir()), "cacheBytes": _size(default_cache_dir())}}


@router.put("")
def save(body: dict[str, Any] = Body(...)):
    try:
        settings = Settings.model_validate(body)
    except ValidationError as exc:
        first = exc.errors()[0]
        raise ValueError(f"{'.'.join(map(str, first['loc']))}: {first['msg']}") from exc
    store.write_settings(settings.model_dump_json())
    return {"settings": settings.model_dump()}


@router.post("/backup")
def backup():
    """A zip of Tailorkit's own data: the database (copied consistently) and the saved work."""
    home = store.home()
    store.read_settings()   # makes the database if there is none yet
    buffer = io.BytesIO()
    with tempfile.TemporaryDirectory() as folder, zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as out:
        copy = Path(folder) / "tailorkit.db"
        source, target = sqlite3.connect(home / "tailorkit.db"), sqlite3.connect(copy)
        try:
            source.backup(target)
        finally:
            source.close()
            target.close()
        out.write(copy, "tailorkit.db")
        for path in sorted((home / "data_source").rglob("*")):
            if path.is_file() and not path.is_symlink() and not path.name.endswith(".tmp"):
                out.write(path, path.relative_to(home).as_posix())
    return Response(buffer.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="tailorkit-backup.zip"'})


@router.post("/clear-cache")
def clear_cache():
    """The codebase map cache only: it is rebuilt on the next map."""
    shutil.rmtree(default_cache_dir(), ignore_errors=True)
    return {"cacheBytes": 0}


@router.post("/open-folder")
def open_folder():
    """Show Tailorkit's data folder in the file manager. The path is ours, never the client's."""
    folder = store.home()
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    if hasattr(os, "startfile"):   # Windows
        os.startfile(folder)
        return {"opened": str(folder)}
    command = shutil.which("open" if sys.platform == "darwin" else "xdg-open")
    if not command:
        raise ValueError(f"no file manager found: the folder is {folder}")
    subprocess.Popen([command, str(folder)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return {"opened": str(folder)}

"""Two private copies of the project, one per side. The source is only ever read (spec "sandbox")."""
from __future__ import annotations

import fnmatch
import hashlib
import json
import os
import shutil
import tempfile
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path

from ..scanner.options import DEFAULT_IGNORED_DIRS
from ..security import is_secret_path
from . import BenchError

MANIFEST = ".claude/tailorkit/manifest.json"
NEUTRAL_MANIFEST = ".tailorkit/manifest.json"  # Hermes-only toolkits, and older installs
SIDES = ("native", "tailorkit")
# .tailorkit holds the reference answers; settings and MCP files can run hooks and external servers.
ALWAYS_EXCLUDED_DIRS = frozenset({".git", ".tailorkit"})
ALWAYS_EXCLUDED_FILES = (MANIFEST, ".claude/settings.json", ".claude/settings.local.json", ".mcp.json")


def iter_files(root: Path, excludes: tuple[str, ...] = (), allow: tuple[str, ...] = ()) -> Iterator[str]:
    """Root-relative POSIX paths of the regular files that may enter a sandbox. Symlinks are skipped."""
    ignored = set(DEFAULT_IGNORED_DIRS) | ALWAYS_EXCLUDED_DIRS
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in ignored)
        for name in sorted(files):
            path = Path(folder) / name
            rel = path.relative_to(root).as_posix()
            if path.is_symlink() or not path.is_file() or rel in ALWAYS_EXCLUDED_FILES:
                continue
            if any(fnmatch.fnmatch(rel, pattern) for pattern in excludes):
                continue
            if is_secret_path(rel) and rel not in allow:
                continue
            yield rel


def _file_sha(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def snapshot(root: Path, excludes: tuple[str, ...] = (), allow: tuple[str, ...] = ()) -> dict[str, str]:
    return {rel: _file_sha(root / rel) for rel in iter_files(root, excludes, allow)}


def _manifest(root: Path) -> Path | None:
    return next((root / p for p in (MANIFEST, NEUTRAL_MANIFEST) if (root / p).is_file()), None)


def toolkit_files(root: Path) -> list[str]:
    """Files tailorkit generated that are installed in the project, from its manifest."""
    path = _manifest(root)
    if path is None:
        raise BenchError(f"{MANIFEST} not found: build a toolkit and unzip it into the project first")
    entries = json.loads(path.read_text("utf-8"))["files"]
    return [e["path"] for e in entries if (root / e["path"]).is_file()]


def hash_toolkit(shas: dict[str, str]) -> str:
    """Identifies a toolkit from its files (path -> sha256), to tell whether a run tested the same one."""
    return hashlib.sha256("".join(f"{p}:{shas[p]}\n" for p in sorted(shas)).encode()).hexdigest()[:16]


def content_shas(toolkit: dict[str, str]) -> dict[str, str]:
    return {p: hashlib.sha256(text.encode()).hexdigest() for p, text in toolkit.items()}


@dataclass
class Sandbox:
    source: Path
    base: Path
    before: dict[str, str]
    excludes: tuple[str, ...] = ()
    allow: tuple[str, ...] = ()
    stripped: list[str] = field(default_factory=list)   # removed from the native copy
    toolkit_hash: str = ""

    def side(self, name: str) -> Path:
        return self.base / name

    def changed_source_files(self) -> list[str]:
        after = snapshot(self.source, self.excludes, self.allow)
        return sorted(p for p in self.before.keys() | after.keys() if self.before.get(p) != after.get(p))

    def remove(self) -> None:
        shutil.rmtree(self.base, ignore_errors=True)


def installed_files(root: Path) -> list[str]:
    """Like toolkit_files, but empty when no toolkit is installed."""
    return toolkit_files(root) if _manifest(root) else []


def create(project: str, excludes: tuple[str, ...] = (), allow: tuple[str, ...] = (),
           toolkit: dict[str, str] | None = None) -> Sandbox:
    """Without `toolkit`, the installed one is compared with none.

    With `toolkit` (path -> content, not installed), the tailorkit copy gets it in place of any installed one;
    the project's own files stay on both sides, except where the toolkit has a file of the same path."""
    source = Path(project).resolve(strict=True)
    installed = set(toolkit_files(source) if toolkit is None else installed_files(source))
    before = snapshot(source, excludes, allow)
    base = Path(tempfile.mkdtemp(prefix="tk-bench-")).resolve()
    box = Sandbox(source, base, before, excludes, allow)
    if source in base.parents:
        box.remove()
        raise BenchError("the temporary directory is inside the project: set TMPDIR elsewhere")
    for side in SIDES:
        box.side(side).mkdir()
        for rel in before:
            if rel in installed and (side == "native" or toolkit is not None):
                continue
            target = box.side(side) / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / rel, target)
    for rel, content in (toolkit or {}).items():
        target = box.side("tailorkit") / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, "utf-8")
    box.stripped = sorted(installed & before.keys())
    box.toolkit_hash = hash_toolkit({p: before[p] for p in box.stripped} if toolkit is None else content_shas(toolkit))
    return box

"""Read-only, root-confined filesystem access for the Scanner.

Guarantees: never writes; never follows a link leaving the root; never opens a secret file;
returns only root-relative POSIX paths.
"""
from __future__ import annotations

import os
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path

import pathspec

from ..security import is_secret_path
from .options import DEFAULT_IGNORED_DIRS, ScanOptions
from .result import ScanError


@dataclass(frozen=True)
class FileInfo:
    rel: str
    size: int


@dataclass
class WalkResult:
    files: list[FileInfo] = field(default_factory=list)
    dirs: list[str] = field(default_factory=list)
    skipped: dict[str, int] = field(default_factory=lambda: {
        "secret_files": 0, "ignored": 0, "too_large": 0, "outside_root": 0, "symlinks": 0,
    })
    sampled: bool = False
    warnings: list[str] = field(default_factory=list)


class SafeRoot:
    def __init__(self, root: str | os.PathLike[str], options: ScanOptions | None = None):
        self.options = options or ScanOptions()
        p = Path(root)
        if not p.exists():
            raise ScanError("project path does not exist")
        if not p.is_dir():
            raise ScanError("project path is not a directory")
        if not os.access(p, os.R_OK | os.X_OK):
            raise ScanError("project path is not readable")
        self.root = p.resolve(strict=True)

    # ---- path safety -------------------------------------------------------------------------
    def _inside(self, path: Path) -> bool:
        try:
            path.resolve(strict=False).relative_to(self.root)
            return True
        except (ValueError, OSError):
            return False

    def resolve_rel(self, rel: str) -> Path | None:
        """Absolute path for a root-relative path, or None if it escapes the root."""
        if not rel or rel.startswith(("/", "\\", "~")) or ".." in rel.replace("\\", "/").split("/") or ":" in rel:
            return None
        target = self.root / rel
        return target if self._inside(target) else None

    # ---- reading -----------------------------------------------------------------------------
    def read_text(self, rel: str, max_bytes: int | None = None) -> str | None:
        """Read a text file safely. Returns None for secrets, escapes, links, oversize or unreadable files."""
        if is_secret_path(rel):
            return None
        target = self.resolve_rel(rel)
        if target is None or target.is_symlink() and not self._inside(target):
            return None
        limit = max_bytes if max_bytes is not None else self.options.max_read_bytes
        try:
            if not target.is_file() or target.stat().st_size > limit:
                return None
            with open(target, "rb") as fh:
                data = fh.read(limit + 1)
        except OSError:
            return None
        if b"\x00" in data[:4096]:
            return None  # binary
        return data.decode("utf-8-sig", errors="replace")

    def exists(self, rel: str) -> bool:
        t = self.resolve_rel(rel)
        return bool(t and t.exists())

    def list_dir(self, rel: str) -> list[tuple[str, bool]]:
        """Sorted (name, is_dir) entries of a root-confined directory; links leaving the root are dropped."""
        target = self.resolve_rel(rel) if rel else self.root
        if target is None or not target.is_dir():
            return []
        out: list[tuple[str, bool]] = []
        try:
            for e in os.scandir(target):
                p = Path(e.path)
                if e.is_symlink() and not self._inside(p):
                    continue
                out.append((e.name, e.is_dir()))
        except OSError:
            return []
        return sorted(out)

    # ---- walking -----------------------------------------------------------------------------
    def _load_ignore(self, rel_dir: str) -> pathspec.PathSpec | None:
        names = [".gitignore"] + ([".git/info/exclude"] if rel_dir == "" else [])
        lines: list[str] = []
        for n in names:
            text = self.read_text(f"{rel_dir}/{n}" if rel_dir else n, 1_000_000)
            if text:
                lines.extend(text.splitlines())
        return pathspec.GitIgnoreSpec.from_lines(lines) if lines else None

    def walk(self) -> WalkResult:
        """Breadth-first walk, so truncation (max files / timeout) drops the deepest entries first."""
        o = self.options
        res = WalkResult()
        deadline = time.monotonic() + o.timeout_seconds
        specs: dict[str, pathspec.PathSpec | None] = {}
        queue: deque[str] = deque([""])
        while queue:
            rel_dir = queue.popleft()
            if o.respect_gitignore and rel_dir not in specs:
                specs[rel_dir] = self._load_ignore(rel_dir)
            base = self.root / rel_dir if rel_dir else self.root
            try:
                entries = sorted(os.scandir(base), key=lambda e: e.name)
            except OSError:
                res.warnings.append(f"unreadable directory: {rel_dir or '.'}")
                continue
            for e in entries:
                rel = f"{rel_dir}/{e.name}" if rel_dir else e.name
                if e.is_symlink():
                    if not self._inside(Path(e.path)):
                        res.skipped["outside_root"] += 1
                    else:
                        res.skipped["symlinks"] += 1
                    continue
                is_dir = e.is_dir(follow_symlinks=False)
                if is_dir and o.use_default_ignores and e.name in DEFAULT_IGNORED_DIRS:
                    res.skipped["ignored"] += 1
                    continue
                if o.respect_gitignore and self._git_ignored(rel, is_dir, specs):
                    res.skipped["ignored"] += 1
                    continue
                if is_dir:
                    res.dirs.append(rel)
                    queue.append(rel)
                    continue
                if not e.is_file(follow_symlinks=False):
                    continue
                if is_secret_path(rel):
                    res.skipped["secret_files"] += 1
                    continue
                try:
                    size = e.stat(follow_symlinks=False).st_size
                except OSError:
                    continue
                if size > o.max_read_bytes:
                    res.skipped["too_large"] += 1
                res.files.append(FileInfo(rel, size))
                if len(res.files) >= o.max_files or time.monotonic() > deadline:
                    res.sampled = True
                    res.warnings.append("scan truncated (file or time limit): results are sampled")
                    return res
        return res

    @staticmethod
    def _git_ignored(rel: str, is_dir: bool, specs: dict[str, pathspec.PathSpec | None]) -> bool:
        for base, spec in specs.items():
            if spec is None:
                continue
            if base and not rel.startswith(base + "/"):
                continue
            sub = rel[len(base) + 1:] if base else rel
            if spec.match_file(sub + "/" if is_dir else sub):
                return True
        return False

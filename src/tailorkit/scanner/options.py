from __future__ import annotations

from dataclasses import dataclass

DEFAULT_IGNORED_DIRS: frozenset[str] = frozenset({
    ".git", "node_modules", "dist", "build", "out", "target", "bin", "obj", ".venv", "venv",
    "__pycache__", ".next", ".nuxt", "coverage", ".gradle", ".idea", ".vs", "vendor",
    ".tox", ".mypy_cache", ".pytest_cache", ".ruff_cache",
})


@dataclass(frozen=True)
class ScanOptions:
    max_files: int = 50_000
    max_read_bytes: int = 1_000_000
    timeout_seconds: float = 30.0
    use_default_ignores: bool = True
    respect_gitignore: bool = True
    max_loc_files: int = 3_000       # LOC is counted on this many files, then extrapolated by size
    max_manifest_depth: int = 3

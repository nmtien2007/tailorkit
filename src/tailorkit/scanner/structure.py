"""Monorepo, modules, migrations, workspace expansion."""
from __future__ import annotations

import fnmatch
from pathlib import PurePosixPath

from .manifests import Manifest
from .safefs import FileInfo, SafeRoot

MIGRATION_DIRS = frozenset({"migrations", "alembic", "flyway", "liquibase"})
NOT_MODULE_DIRS = frozenset({"test", "tests", "docs", "examples", "example", "fixtures", "samples"})
MONOREPO_FILES = frozenset({"pnpm-workspace.yaml", "lerna.json", "nx.json", "turbo.json", "rush.json"})


def _workspace_globs(root: SafeRoot, manifests: list[Manifest], filenames: set[str]) -> list[str]:
    globs: list[str] = []
    for m in manifests:
        if "/" not in m.rel:
            globs.extend(m.workspaces)
    if "pnpm-workspace.yaml" in filenames:
        text = root.read_text("pnpm-workspace.yaml") or ""
        in_pkgs = False
        for line in text.splitlines():
            if line.startswith("packages:"):
                in_pkgs = True
            elif in_pkgs and line.strip().startswith("-"):
                globs.append(line.strip()[1:].strip().strip("'\""))
            elif in_pkgs and line.strip() and not line.startswith((" ", "\t")):
                in_pkgs = False
    return [g for g in globs if not g.startswith("!")]


def detect(
    root: SafeRoot, manifests: list[Manifest], files: list[FileInfo], dirs: list[str],
    filenames: set[str]) -> tuple[bool, list[dict], bool]:
    """Return (monorepo, modules, has_migrations)."""
    dir_set = set(dirs)
    modules: dict[str, str] = {}
    globs = _workspace_globs(root, manifests, filenames)
    for g in globs:
        segs = g.strip("/").removeprefix("./").replace("/**", "/*").split("/")
        for d in dirs:
            parts = d.split("/")
            if len(parts) == len(segs) and all(fnmatch.fnmatchcase(a, b) for a, b in zip(parts, segs, strict=False)):
                modules[d] = PurePosixPath(d).name
    sub_manifest_dirs = sorted({str(PurePosixPath(m.rel).parent) for m in manifests if "/" in m.rel})
    monorepo = bool(globs) or bool(filenames & MONOREPO_FILES) or len(sub_manifest_dirs) >= 2
    if monorepo and not modules:
        for d in sub_manifest_dirs:
            modules[d] = PurePosixPath(d).name
    if not modules and "src" in dir_set:
        for d in dirs:
            p = PurePosixPath(d)
            if len(p.parts) == 2 and p.parts[0] == "src" and p.name not in {"test", "tests", "__tests__", "assets", "common", "shared"}:
                modules[d] = p.name
        # a top-level package next to src/ (a web UI, say) is a module too
        for d in sub_manifest_dirs:
            if "/" not in d and d != "src" and d.lower() not in NOT_MODULE_DIRS:
                modules[d] = d
    migrations = any(PurePosixPath(d).name.lower() in MIGRATION_DIRS for d in dirs) or any(
        d.endswith("db/migrate") or d.endswith("prisma/migrations") for d in dirs
    )
    mods = [{"name": n, "path": p} for p, n in sorted(modules.items())]
    return monorepo, mods, migrations

"""Scanner: read-only, offline, deterministic. `scan_project(root) -> ScanResult`."""
from __future__ import annotations

import os
import re
from pathlib import PurePosixPath
from typing import Any

from ..schemas import SPEC_SCHEMA, subschema, validation_errors
from . import aiconfig, architecture, commands, languages, manifests, structure, testing_ci
from .frameworks import FRAMEWORK_DEPS
from .options import ScanOptions
from .result import ScanError, ScanResult
from .safefs import SafeRoot

__all__ = ["scan_project", "ScanOptions", "ScanResult", "ScanError"]

NOT_DETECTABLE = [
    "design patterns in use / forbidden (arch question group 'design pattern')",
    "SOLID strictness and thresholds",
    "legacy / forbidden-to-edit paths",
    "team size, roles, review process, autonomy",
    "import direction between layers (v2: needs import analysis)",
    "test strategy, coverage target, naming and error-handling conventions",
    "commit convention and PR rules",
]


CSPROJ_SUFFIXES = (".csproj", ".fsproj")
SAMPLE_DIR_RE = re.compile(r"^(examples?|samples?|fixtures?|testdata|(example|sample)[_-].+)$", re.I)


def _sample_roots(files: list[Any]) -> tuple[str, ...]:
    """Directories (as "path/" prefixes) holding a demo project: sample-like path *and* its own manifest.

    The manifest requirement keeps ordinary packages such as `com/example/shop` in the scan.
    """
    roots = set()
    for f in files:
        path = PurePosixPath(f.rel)
        if not (path.name in manifests.MANIFEST_NAMES or path.suffix in CSPROJ_SUFFIXES):
            continue
        if any(SAMPLE_DIR_RE.match(part) for part in path.parts[:-1]):
            roots.add(f"{path.parent}/")
    return tuple(sorted(roots))


def _without_samples(files: list[Any], dirs: list[str], warnings: list[str]) -> tuple[list[Any], list[str]]:
    """Drop demo projects so they do not show up as the project's own languages, modules or frameworks."""
    roots = _sample_roots(files)
    own = [f for f in files if not f.rel.startswith(roots)]
    if not roots or not any(languages.language_of(f.rel) for f in own):
        return files, dirs   # nothing to drop, or the samples are all there is
    warnings.append("sample/example projects ignored: " + ", ".join(r.rstrip("/") for r in roots))
    return own, [d for d in dirs if not f"{d}/".startswith(roots)]


def _dotnet_manifest(sroot: SafeRoot, rel: str) -> manifests.Manifest:
    text = sroot.read_text(rel) or ""
    deps = {m.lower() for m in re.findall(r'(?:Include|Sdk)="([^"]+)"', text)}
    return manifests.Manifest(rel, "dotnet", deps)


def _parse_manifests(sroot: SafeRoot, files: list[Any], max_depth: int, warnings: list[str]) -> list[manifests.Manifest]:
    parsed: list[manifests.Manifest] = []
    for f in files:
        path = PurePosixPath(f.rel)
        is_dotnet = path.suffix in CSPROJ_SUFFIXES
        if not (path.name in manifests.MANIFEST_NAMES or is_dotnet) or len(path.parts) - 1 > max_depth:
            continue
        manifest = _dotnet_manifest(sroot, f.rel) if is_dotnet else manifests.parse(sroot, f.rel, warnings)
        if manifest:
            parsed.append(manifest)
    return sorted(parsed, key=lambda m: m.rel)


def _detect_package_managers(parsed: list[manifests.Manifest], filenames: set[str]) -> list[str]:
    found = sorted({manifests.LOCKFILES[n] for n in filenames if n in manifests.LOCKFILES})
    if not found and any(m.kind == "node" for m in parsed):
        return ["npm"]
    return found


def _detect_frameworks(parsed: list[manifests.Manifest]) -> list[str]:
    all_deps: set[str] = set().union(*(m.deps for m in parsed)) if parsed else set()
    return sorted({FRAMEWORK_DEPS[d] for d in all_deps if d in FRAMEWORK_DEPS})


def scan_project(root: str | os.PathLike[str], options: ScanOptions | None = None) -> ScanResult:
    opts = options or ScanOptions()
    sroot = SafeRoot(root, opts)
    walk = sroot.walk()
    warnings = list(walk.warnings)
    files, dirs = _without_samples(walk.files, walk.dirs, warnings)
    filenames = {PurePosixPath(f.rel).name for f in files}

    parsed = _parse_manifests(sroot, files, opts.max_manifest_depth, warnings)
    langs, _src_files, loc = languages.compute(files, sroot)
    if not langs:
        langs = [{"name": "unknown", "share": 0}]
        warnings.append("no source files recognised")
    package_managers = _detect_package_managers(parsed, filenames)
    monorepo, modules, has_migrations = structure.detect(sroot, parsed, files, dirs, filenames)
    ai_items, ai_flags = aiconfig.scan(sroot, warnings)
    arch, arch_warnings = architecture.detect(dirs)
    warnings.extend(arch_warnings)

    facts = {
        "languages": langs,
        "frameworks": _detect_frameworks(parsed),
        "packageManagers": package_managers,
        "commands": commands.detect(sroot, parsed, package_managers, filenames),
        "tests": testing_ci.detect_tests(parsed, files, dirs, filenames),
        "ci": testing_ci.detect_ci(files, filenames, dirs),
        "monorepo": monorepo,
        "modules": modules,
        "hasMigrations": has_migrations,
        "existingAiConfig": ai_flags,
        "stats": {"files": len(walk.files), "loc": loc, "sampled": walk.sampled},
    }
    errors = validation_errors(subschema(SPEC_SCHEMA, "ProjectFacts"), facts)
    if errors:  # a scanner bug, surface loudly rather than emit invalid data
        raise RuntimeError("scanner produced invalid ProjectFacts: " + "; ".join(errors))
    if walk.skipped["secret_files"]:
        warnings.append(f"{walk.skipped['secret_files']} sensitive file(s) skipped (never read)")
    return ScanResult(facts=facts, architecture=arch, warnings=sorted(set(warnings)), skipped=dict(walk.skipped),
                      ai_config=ai_items, notes=list(NOT_DETECTABLE))

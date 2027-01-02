from __future__ import annotations

import re
from collections import Counter
from pathlib import PurePosixPath

from .frameworks import E2E_DEPS, TEST_DEPS
from .manifests import Manifest
from .safefs import FileInfo

CI_MARKERS: tuple[tuple[str, str], ...] = (
    (".gitlab-ci.yml", "gitlab-ci"), ("azure-pipelines.yml", "azure-pipelines"), ("Jenkinsfile", "jenkins"),
    (".travis.yml", "travis"), ("bitbucket-pipelines.yml", "bitbucket-pipelines"), ("appveyor.yml", "appveyor"),
)
_TEST_FILE_HINTS = (".test.", ".spec.", "_test.", "test_", "tests.", "_spec.")
_TEST_DIR_NAMES = frozenset({"test", "tests", "__tests__", "spec", "e2e", "t"})
_NOT_OWN_TESTS = frozenset({"examples", "example", "fixtures", "samples", "sample_project", "testdata", "docs"})
# (file name, the glob that names it); "{0}" is the extension that matched
_TEST_NAMES = (
    (re.compile(r"^test_.*\.py$"), "test_*.py"), (re.compile(r".*_test\.py$"), "*_test.py"),
    (re.compile(r".*\.spec\.([jt]sx?)$"), "*.spec.{0}"), (re.compile(r".*\.test\.([jt]sx?)$"), "*.test.{0}"),
    (re.compile(r".*_test\.go$"), "*_test.go"), (re.compile(r".*_spec\.rb$"), "*_spec.rb"),
    (re.compile(r".*Tests?\.(java|kt|cs|php)$"), "*Test*.{0}"),
)
MIN_SHARE = 0.1          # a folder or naming style used by fewer test files than this is not reported
DIR_COVERAGE = 0.8       # report folders only when they hold most tests; otherwise tests sit next to the code
MAX_TEST_DIRS = 4


def _test_pattern(name: str) -> str | None:
    for regex, glob in _TEST_NAMES:
        if found := regex.match(name):
            return glob.format(*found.groups())
    return None


def _common(counts: Counter[str], total: int) -> list[str]:
    return sorted(k for k, n in counts.most_common(MAX_TEST_DIRS) if n >= total * MIN_SHARE)


def test_layout(files: list[FileInfo]) -> tuple[list[str], list[str]]:
    """(folders that hold the tests, file name globs), read from the test files themselves; empty when unclear."""
    dirs: Counter[str] = Counter()
    patterns: Counter[str] = Counter()
    for f in files:
        parts = PurePosixPath(f.rel).parts
        pattern = _test_pattern(parts[-1])
        if not pattern or _NOT_OWN_TESTS.intersection(parts[:-1]):
            continue
        patterns[pattern] += 1
        depth = next((i for i, part in enumerate(parts[:-1]) if part.lower() in _TEST_DIR_NAMES), None)
        if depth is not None:
            dirs["/".join(parts[: depth + 1])] += 1
    total = sum(patterns.values())
    kept = _common(dirs, total)
    if sum(dirs[d] for d in kept) < total * DIR_COVERAGE:
        kept = []
    return kept, _common(patterns, total)


def detect_tests(manifests: list[Manifest], files: list[FileInfo], dirs: list[str], filenames: set[str]) -> dict:
    deps: set[str] = set().union(*(m.deps for m in manifests)) if manifests else set()
    fw = {TEST_DEPS[d] for d in deps if d in TEST_DEPS}
    if "jest.config.js" in filenames or "jest.config.ts" in filenames:
        fw.add("jest")
    if "pytest.ini" in filenames or "conftest.py" in filenames:
        fw.add("pytest")
    if any(n.endswith("Tests.csproj") or n.endswith("Test.csproj") for n in filenames):
        fw.add("xunit/nunit")
    if "go.mod" in filenames and any(f.rel.endswith("_test.go") for f in files):
        fw.add("go-test")
    e2e = {E2E_DEPS[d] for d in deps if d in E2E_DEPS}
    for cfg, label in (("playwright.config.ts", "playwright"), ("playwright.config.js", "playwright"),
                       ("cypress.config.ts", "cypress"), ("cypress.config.js", "cypress")):
        if cfg in filenames:
            e2e.add(label)
    test_dirs = any(PurePosixPath(d).name.lower() in ("test", "tests", "__tests__", "spec", "e2e") for d in dirs)
    test_files = any(any(h in PurePosixPath(f.rel).name.lower() for h in _TEST_FILE_HINTS) for f in files)
    out: dict = {"present": bool(fw or e2e or test_dirs or test_files)}
    if fw:
        out["frameworks"] = sorted(fw)
    out["e2e"] = bool(e2e) or any(PurePosixPath(d).name.lower() in ("e2e", "cypress") for d in dirs)
    test_folders, name_patterns = test_layout(files)
    if test_folders:
        out["dirs"] = test_folders
    if name_patterns:
        out["namePatterns"] = name_patterns
    return out


def detect_ci(files: list[FileInfo], filenames: set[str], dirs: list[str]) -> list[str]:
    ci: set[str] = set()
    if any(f.rel.startswith(".github/workflows/") for f in files):
        ci.add("github-actions")
    if any(f.rel.startswith(".circleci/") for f in files):
        ci.add("circleci")
    for name, label in CI_MARKERS:
        if name in filenames:
            ci.add(label)
    return sorted(ci)

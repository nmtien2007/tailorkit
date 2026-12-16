from __future__ import annotations

from pathlib import PurePosixPath

from .frameworks import E2E_DEPS, TEST_DEPS
from .manifests import Manifest
from .safefs import FileInfo

CI_MARKERS: tuple[tuple[str, str], ...] = (
    (".gitlab-ci.yml", "gitlab-ci"), ("azure-pipelines.yml", "azure-pipelines"), ("Jenkinsfile", "jenkins"),
    (".travis.yml", "travis"), ("bitbucket-pipelines.yml", "bitbucket-pipelines"), ("appveyor.yml", "appveyor"),
)
_TEST_FILE_HINTS = (".test.", ".spec.", "_test.", "test_", "tests.", "_spec.")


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

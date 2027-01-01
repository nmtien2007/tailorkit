"""build/test/lint/run commands, only when there is evidence. Otherwise null (never guess)."""
from __future__ import annotations

import re

from .manifests import Manifest
from .safefs import SafeRoot

_RUNNERS = {"npm": "npm run", "yarn": "yarn", "pnpm": "pnpm", "bun": "bun run"}
_KEYS = {
    "build": ("build",),
    "test": ("test",),
    "lint": ("lint",),
    "run": ("start", "dev", "serve", "run"),
}


Commands = dict[str, str | None]
_DEAD_RECIPE = re.compile(r"setup\.py\s+test\b")   # setuptools removed this command
_PLAIN_TEST_RUNNERS = ("npm", "yarn", "pnpm", "bun")   # these run `<pm> test` directly


def _set_default(cmds: Commands, key: str, value: str) -> None:
    """Evidence found first wins: a later source never overwrites a command."""
    if cmds[key] is None:
        cmds[key] = value


def _node_commands(cmds: Commands, manifest: Manifest, package_managers: list[str]) -> None:
    pm = next((p for p in package_managers if p in _RUNNERS), "npm")
    for key, script_names in _KEYS.items():
        script = next((n for n in script_names if n in manifest.scripts), None)
        if script is None:
            continue
        if script == "test" and pm in _PLAIN_TEST_RUNNERS:
            _set_default(cmds, key, f"{pm} test")
        elif script == "start" and pm == "npm":
            _set_default(cmds, key, "npm start")
        else:
            _set_default(cmds, key, f"{_RUNNERS[pm]} {script}")


def _python_commands(cmds: Commands, manifest: Manifest) -> None:
    if "pytest" in manifest.deps:
        _set_default(cmds, "test", "pytest")
    if "ruff" in manifest.deps:
        _set_default(cmds, "lint", "ruff check .")
    elif "flake8" in manifest.deps:
        _set_default(cmds, "lint", "flake8")


def _wrapped_commands(cmds: Commands, wrapper: str, build: str) -> None:
    _set_default(cmds, "build", f"{wrapper} {build}")
    _set_default(cmds, "test", f"{wrapper} test")


def _manifest_commands(cmds: Commands, manifest: Manifest, package_managers: list[str], filenames: set[str]) -> None:
    if manifest.kind == "node":
        _node_commands(cmds, manifest, package_managers)
    elif manifest.kind == "python":
        _python_commands(cmds, manifest)
    elif manifest.kind == "maven":
        _wrapped_commands(cmds, "./mvnw" if "mvnw" in filenames else "mvn", "package")
    elif manifest.kind == "gradle":
        _wrapped_commands(cmds, "./gradlew" if "gradlew" in filenames else "gradle", "build")
    elif manifest.kind == "go":
        _set_default(cmds, "build", "go build ./...")
        _set_default(cmds, "test", "go test ./...")
    elif manifest.kind == "cargo":
        for key, command in (("build", "cargo build"), ("test", "cargo test"), ("lint", "cargo clippy"), ("run", "cargo run")):
            _set_default(cmds, key, command)


def _makefile_commands(cmds: Commands, root: SafeRoot) -> None:
    """Targets the team declared: they outrank commands guessed from dependencies or the build tool."""
    text = root.read_text("Makefile") or ""
    rules = re.findall(r"^([A-Za-z0-9_.-]+)[ \t]*:(?!=).*((?:\n\t.*)*)", text, re.M)
    targets = {name for name, recipe in rules if not _DEAD_RECIPE.search(recipe)}
    for key, script_names in _KEYS.items():
        target = next((n for n in script_names if n in targets), None)
        if target:
            _set_default(cmds, key, f"make {target}")


def detect(root: SafeRoot, manifests: list[Manifest], package_managers: list[str], filenames: set[str]) -> Commands:
    cmds: Commands = {"build": None, "test": None, "lint": None, "run": None}
    # evidence found first wins: package.json scripts, then Makefile targets, then what the other manifests imply
    root_manifests = [m for m in manifests if "/" not in m.rel]
    for manifest in (m for m in root_manifests if m.kind == "node"):
        _manifest_commands(cmds, manifest, package_managers, filenames)
    if "Makefile" in filenames:
        _makefile_commands(cmds, root)
    for manifest in (m for m in root_manifests if m.kind != "node"):
        _manifest_commands(cmds, manifest, package_managers, filenames)
    if any(n.endswith((".csproj", ".sln")) for n in filenames):
        _set_default(cmds, "build", "dotnet build")
        _set_default(cmds, "test", "dotnet test")
    return cmds

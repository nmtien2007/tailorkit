"""Parse dependency manifests. Corrupt files only produce warnings."""
from __future__ import annotations

import json
import re
import tomllib
from dataclasses import dataclass, field
from pathlib import PurePosixPath

from .safefs import SafeRoot

LOCKFILES: dict[str, str] = {
    "package-lock.json": "npm", "yarn.lock": "yarn", "pnpm-lock.yaml": "pnpm", "bun.lockb": "bun", "bun.lock": "bun",
    "poetry.lock": "poetry", "uv.lock": "uv", "Pipfile.lock": "pipenv", "Cargo.lock": "cargo", "go.sum": "go",
    "composer.lock": "composer", "Gemfile.lock": "bundler", "packages.lock.json": "nuget",
}
MANIFEST_NAMES = frozenset({
    "package.json", "pyproject.toml", "requirements.txt", "pom.xml", "build.gradle", "build.gradle.kts",
    "go.mod", "Cargo.toml", "composer.json", "Gemfile",
})


@dataclass
class Manifest:
    rel: str
    kind: str
    deps: set[str] = field(default_factory=set)
    scripts: dict[str, str] = field(default_factory=dict)
    workspaces: list[str] = field(default_factory=list)
    name: str | None = None


def _norm(dep: str) -> str:
    return re.split(r"[<>=!~\[; @]", dep.strip(), maxsplit=1)[0].lower()


def parse(root: SafeRoot, rel: str, warnings: list[str]) -> Manifest | None:
    name = PurePosixPath(rel).name
    text = root.read_text(rel)
    if text is None:
        warnings.append(f"cannot read manifest: {rel}")
        return None
    try:
        if name == "package.json":
            return _package_json(rel, text)
        if name == "pyproject.toml":
            return _pyproject(rel, text)
        if name == "requirements.txt":
            deps = {_norm(ln) for ln in text.splitlines() if ln.strip() and not ln.lstrip().startswith(("#", "-"))}
            return Manifest(rel, "python", deps - {""})
        if name == "pom.xml":
            return Manifest(rel, "maven", {m.lower() for m in re.findall(r"<artifactId>\s*([^<\s]+)\s*</artifactId>", text)})
        if name.startswith("build.gradle"):
            deps = {m.lower() for m in re.findall(r"""['"]([\w.\-]+):([\w.\-]+)(?::[^'"]*)?['"]""", text) for m in m}
            deps |= {m.lower() for m in re.findall(r"""id\(?\s*['"]([\w.\-]+)['"]""", text)}
            return Manifest(rel, "gradle", deps)
        if name == "go.mod":
            deps = {m.lower() for m in re.findall(r"^\s*(?:require\s+)?([\w.\-]+\.[\w.\-]+/[\w./\-]+)\s+v", text, re.M)}
            mod = re.search(r"^module\s+(\S+)", text, re.M)
            return Manifest(rel, "go", {d for d in deps}, name=mod.group(1) if mod else None)
        if name == "Cargo.toml":
            data = tomllib.loads(text)
            deps = set(data.get("dependencies", {})) | set(data.get("dev-dependencies", {}))
            ws = data.get("workspace", {}).get("members", [])
            return Manifest(rel, "cargo", {d.lower() for d in deps}, workspaces=list(ws))
        if name == "composer.json":
            data = json.loads(text)
            deps = set(data.get("require", {})) | set(data.get("require-dev", {}))
            return Manifest(rel, "composer", {d.lower() for d in deps})
        if name == "Gemfile":
            return Manifest(rel, "ruby", {m.lower() for m in re.findall(r"^\s*gem\s+['\"]([^'\"]+)['\"]", text, re.M)})
    except (ValueError, tomllib.TOMLDecodeError, AttributeError, TypeError) as exc:
        warnings.append(f"invalid manifest {rel}: {type(exc).__name__}")
    return None


def _package_json(rel: str, text: str) -> Manifest:
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError("not an object")
    deps: set[str] = set()
    for key in ("dependencies", "devDependencies", "peerDependencies"):
        if isinstance(data.get(key), dict):
            deps |= {d.lower() for d in data[key]}
    scripts = {k: v for k, v in (data.get("scripts") or {}).items() if isinstance(v, str)}
    ws = data.get("workspaces", [])
    if isinstance(ws, dict):
        ws = ws.get("packages", [])
    return Manifest(
        rel, "node", deps, scripts, [w for w in ws if isinstance(w, str)], data.get("name") if isinstance(data.get("name"), str) else None)


def _pyproject(rel: str, text: str) -> Manifest:
    data = tomllib.loads(text)
    proj = data.get("project", {})
    deps = {_norm(d) for d in proj.get("dependencies", [])}
    for group in proj.get("optional-dependencies", {}).values():
        deps |= {_norm(d) for d in group}
    for group in data.get("dependency-groups", {}).values():
        deps |= {_norm(d) for d in group if isinstance(d, str)}
    poetry = data.get("tool", {}).get("poetry", {})
    deps |= {d.lower() for d in poetry.get("dependencies", {})} | {d.lower() for d in poetry.get("dev-dependencies", {})}
    for g in poetry.get("group", {}).values():
        deps |= {d.lower() for d in g.get("dependencies", {})}
    deps.discard("python")
    tools = set(data.get("tool", {}))
    deps |= {t for t in tools if t in {"pytest", "ruff", "black", "mypy"}}
    scripts = {k: v for k, v in proj.get("scripts", {}).items() if isinstance(v, str)}
    return Manifest(rel, "python", deps - {""}, scripts, name=proj.get("name") or poetry.get("name"))

"""Detect deployable services (docker-compose build contexts, Dockerfiles) so imports stay inside a service."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Any

import yaml

from ..scanner.safefs import SafeRoot

MAX_COMPOSE_BYTES = 200_000


@dataclass(frozen=True)
class Service:
    name: str
    root: str  # posix dir relative to the project root


def _is_compose(name: str) -> bool:
    low = name.lower()
    return low.endswith((".yml", ".yaml")) and (low.startswith(("docker-compose", "compose")) or ".compose." in low)


def _compose_contexts(safe: SafeRoot, rel: str) -> dict[str, str]:
    """service name -> build context dir (relative to project root) for every service that has a build section."""
    text = safe.read_text(rel, MAX_COMPOSE_BYTES)
    if text is None:
        return {}
    try:
        data: Any = yaml.safe_load(text)
    except yaml.YAMLError:
        return {}
    services = data.get("services") if isinstance(data, dict) else None
    out: dict[str, str] = {}
    if not isinstance(services, dict):
        return out
    base = PurePosixPath(rel).parent
    for name, spec in services.items():
        build = spec.get("build") if isinstance(spec, dict) else None
        ctx = build.get("context", ".") if isinstance(build, dict) else build
        if not isinstance(ctx, str) or "://" in ctx or ctx.startswith(("/", "~", "$")):
            continue
        parts: list[str] = []
        for p in [*base.parts, *ctx.split("/")]:
            if p in ("", "."):
                continue
            if p == "..":
                if not parts:
                    break
                parts.pop()
            else:
                parts.append(p)
        else:
            out[str(name)] = "/".join(parts)
    return out


def detect_services(safe: SafeRoot, rels: list[str]) -> list[Service]:
    """Deployable services only. Returns [] for a single-app repo (a lone root Dockerfile is not a microservice)."""
    roots: dict[str, str] = {}
    for rel in sorted(rels):
        name = PurePosixPath(rel).name
        if _is_compose(name):
            for svc, ctx in _compose_contexts(safe, rel).items():
                if ctx:
                    roots.setdefault(ctx, svc)
    for rel in sorted(rels):
        p = PurePosixPath(rel)
        if p.name == "Dockerfile" or p.name.startswith("Dockerfile.") or p.suffix == ".dockerfile":
            d = str(p.parent)
            if d != ".":
                roots.setdefault(d, p.parent.name)
    names: dict[str, int] = {}
    for n in roots.values():
        names[n] = names.get(n, 0) + 1
    return [Service(name if names[name] == 1 else root, root) for root, name in sorted(roots.items())]


def service_index(services: list[Service]):
    """Return a function mapping a file path to the name of its (innermost) service, or None."""
    by_root = sorted(services, key=lambda s: -len(s.root))

    def service_of(rel: str) -> str | None:
        for s in by_root:
            if rel.startswith(s.root + "/"):
                return s.name
        return None

    return service_of

"""Channel-name settings per service: Spring application.yml/.properties and docker-compose `environment`.

Only values that look like a topic name are kept, and only when looked up by a name found in a publish/consume call.
Env templates (.env.example ...) are never read: they are treated as secret files everywhere in Tailorkit.
"""
from __future__ import annotations

import re
from pathlib import PurePosixPath
from typing import Any

import yaml

from ..scanner.safefs import SafeRoot
from ..security import find_secrets
from .messaging import TOPIC_RE
from .services import Service, _compose_contexts, _is_compose

MAX_CONFIG_BYTES = 200_000
_APP_CONFIG = re.compile(r"^(application|bootstrap)(-[\w.-]+)?\.(ya?ml|properties)$", re.I)
_PLACEHOLDER = re.compile(r"^\$\{([^}:]+)(?::([^}]*))?\}$")


def _flatten(data: Any, prefix: str = "") -> dict[str, str]:
    out: dict[str, str] = {}
    if isinstance(data, dict):
        for k, v in data.items():
            out.update(_flatten(v, f"{prefix}.{k}" if prefix else str(k)))
    elif isinstance(data, list):
        for i, v in enumerate(data):
            out.update(_flatten(v, f"{prefix}[{i}]"))
    elif isinstance(data, (str, int, float)) and not isinstance(data, bool):
        out[prefix] = str(data)
    return out


def _parse_properties(text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if line and not line.startswith(("#", "!")) and "=" in line:
            k, _, v = line.partition("=")
            if k.strip():
                out[k.strip()] = v.strip()
    return out


def _env_list(env: Any) -> dict[str, str]:
    if isinstance(env, dict):
        return {str(k): str(v) for k, v in env.items() if isinstance(v, (str, int, float))}
    if isinstance(env, list):
        return dict(str(e).split("=", 1) for e in env if "=" in str(e))
    return {}


def _compose_env(safe: SafeRoot, rel: str) -> dict[str, dict[str, str]]:
    """build context dir -> environment of that service."""
    text = safe.read_text(rel, MAX_CONFIG_BYTES)
    try:
        services = (yaml.safe_load(text or "") or {}).get("services")
    except (yaml.YAMLError, AttributeError):
        return {}
    contexts = _compose_contexts(safe, rel)
    if not isinstance(services, dict):
        return {}
    return {contexts[n]: _env_list(s.get("environment")) for n, s in services.items() if n in contexts and isinstance(s, dict)}


def load_settings(safe: SafeRoot, rels: list[str], services: list[Service], service_of) -> dict[str | None, dict[str, str]]:
    """service name (None = repo-wide) -> {setting key: value} restricted to topic-shaped, non-secret values."""
    by_root = {s.root: s.name for s in services}
    raw: dict[str | None, dict[str, str]] = {}
    for rel in sorted(rels):
        name = PurePosixPath(rel).name
        if _is_compose(name):
            for root, env in _compose_env(safe, rel).items():
                raw.setdefault(by_root.get(root), {}).update(env)
        elif _APP_CONFIG.match(name):
            text = safe.read_text(rel, MAX_CONFIG_BYTES)
            if text is None:
                continue
            try:
                flat = _parse_properties(text) if name.lower().endswith(".properties") else _flatten(yaml.safe_load(text))
            except yaml.YAMLError:
                continue
            raw.setdefault(service_of(rel), {}).update(flat)
    return {svc: {k: v for k, v in vals.items() if TOPIC_RE.match(v) and not find_secrets(f"{k}={v}")} for svc, vals in raw.items()}


def lookup(settings: dict[str | None, dict[str, str]], service: str | None, key: str) -> str | None:
    """Value for `key` in the service's settings, then repo-wide; relaxed binding (dots, dashes, case) as in Spring."""
    norm = re.sub(r"[-_.]", "", key).lower()
    for scope in (service, None):
        for k, v in settings.get(scope, {}).items():
            if k == key or re.sub(r"[-_.]", "", k).lower() == norm:
                return v
    return None


def resolve_placeholder(settings: dict[str | None, dict[str, str]], service: str | None, topic: str) -> str | None:
    """`${a.b:default}` -> value from settings, else the default, else None. Non-placeholders pass through."""
    m = _PLACEHOLDER.match(topic)
    if not m:
        return topic
    found = lookup(settings, service, m.group(1))
    if found is not None:
        return found
    return m.group(2) if m.group(2) and TOPIC_RE.match(m.group(2)) else None

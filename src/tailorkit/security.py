"""Shared sensitive-file denylist (SPEC 3.2 and 11).

One list used by the Scanner, the AI-config reader and (later) the GraphAdapter, so they never drift.
Matching is on the file *name/path only*, always before a file is opened.
"""
from __future__ import annotations

import fnmatch
import re
from pathlib import PurePosixPath

# Glob patterns matched (case-insensitively) against the file name.
SECRET_NAME_PATTERNS: tuple[str, ...] = (
    ".env",
    ".env.*",
    "*.env",
    "*.pem",
    "*.key",
    "*.p12",
    "*.pfx",
    "*.jks",
    "*.keystore",
    "id_rsa*",
    "id_dsa*",
    "id_ecdsa*",
    "id_ed25519*",
    "credentials*",
    "secrets.*",
    "secret.*",
    "*.tfvars",
    "*.tfstate",
    "*.tfstate.*",
    ".npmrc",
    ".yarnrc.yml",
    ".pypirc",
    ".netrc",
    "_netrc",
    ".git-credentials",
    ".htpasswd",
    "kubeconfig",
    "*.kubeconfig",
    "service-account*.json",
)

# Env templates: they may exist, the tool may list them, but values are never read.
ENV_TEMPLATE_NAMES: frozenset[str] = frozenset({".env.example", ".env.sample", ".env.template"})

# Directory path fragments (posix, lowercase) whose content is cloud/cluster config.
SECRET_DIR_PARTS: tuple[str, ...] = (".aws", ".azure", ".gcloud", ".kube", ".ssh", ".gnupg", ".docker")

# Files never read by the AI-config reader even inside AI-config dirs (may contain keys).
AI_CONFIG_DENY: tuple[str, ...] = ("settings.json", "settings.local.json", ".mcp.json")


def is_secret_path(rel_posix: str) -> bool:
    """True if the relative path names a file that may contain secrets. Name-based only."""
    p = PurePosixPath(rel_posix)
    name = p.name.lower()
    if name in ENV_TEMPLATE_NAMES:
        # Templates are treated as sensitive for reading too: we never need their values.
        return True
    if any(part.lower() in SECRET_DIR_PARTS for part in p.parts[:-1]):
        return True
    return any(fnmatch.fnmatchcase(name, pat) for pat in SECRET_NAME_PATTERNS)


# Content patterns used by the Validator to block export if a secret leaked into generated text.
SECRET_CONTENT_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("private key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("aws access key", re.compile(r"\b(AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("github token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b")),
    ("slack token", re.compile(r"\bxox[abposr]-[A-Za-z0-9-]{10,}\b")),
    ("google api key", re.compile(r"\bAIza[0-9A-Za-z_\-]{35}\b")),
    ("stripe key", re.compile(r"\b(sk|rk)_(live|test)_[0-9A-Za-z]{16,}\b")),
    ("anthropic/openai key", re.compile(r"\bsk-(ant-)?[A-Za-z0-9_\-]{20,}\b")),
    ("jwt", re.compile(r"\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\b")),
)


def find_secrets(text: str) -> list[str]:
    """Names of secret patterns found in text (never the matched values)."""
    return [label for label, rx in SECRET_CONTENT_PATTERNS if rx.search(text)]


# Absolute path detection, used to make sure results never leak machine paths.
ABS_PATH_RE = re.compile(r"(^|[\s\"'(=])(/(home|Users|root|media|mnt|var|tmp|opt|etc)/|[A-Za-z]:[\\/]|\\\\[^\\]+\\)")


def looks_absolute(text: str) -> bool:
    return bool(ABS_PATH_RE.search(text))

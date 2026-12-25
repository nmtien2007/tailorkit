"""Service-to-service HTTP calls: URL literals like `http://orders:8080/api` whose host is a bare name.

Only the host is kept (never paths, query strings or credentials), and the builder drops every host that is not the
name of a detected service, so external URLs are not recorded. Dynamic URLs (f-strings, env lookups) are not guessed.
"""
from __future__ import annotations

import re

from .messaging import _STRING_TYPES, string_value

URL_RE = re.compile(r"^(?:https?|grpc)://(?:[^/@\s]*@)?([a-z][a-z0-9_-]{0,62})(?::\d{1,5})?(?:[/?#].*)?$", re.I)
MAX_CALLS = 200


def extract_http(root) -> list[tuple[str, int]]:
    """(host, line) for each literal URL pointing at a dot-less host name; localhost is ignored."""
    found: set[tuple[str, int]] = set()
    stack = [root]
    while stack and len(found) < MAX_CALLS:
        node = stack.pop()
        if node.type in _STRING_TYPES:
            value = string_value(node)
            m = URL_RE.match(value) if value else None
            if m and m.group(1).lower() != "localhost":
                found.add((m.group(1).lower(), node.start_point[0] + 1))
            continue
        stack.extend(node.children)
    return sorted(found)

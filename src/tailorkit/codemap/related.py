"""One file's direct neighbours in the graph, short enough for an agent to read instead of the whole graph."""
from __future__ import annotations

from .builder import CodebaseMap, is_test_path, message_sites

LIMIT = 10  # per group, so a file that everything imports does not flood the context


def _group(title: str, items: list[str], limit: int) -> list[str]:
    if not items:
        return [f"{title}: none"]
    more = [f"  … +{len(items) - limit} more"] if len(items) > limit else []
    return [f"{title} ({len(items)}):", *(f"  {i}" for i in items[:limit]), *more]


def render_related(cm: CodebaseMap, rel: str, limit: int = LIMIT) -> str | None:
    """Importers, imports, tests and message peers of one parsed file; None if the file is not in the graph."""
    if rel not in cm.graph:
        return None
    importers = sorted(cm.graph.predecessors(rel))
    lines = [rel]
    lines += _group("imported by", [f for f in importers if not is_test_path(f)], limit)
    lines += _group("imports", sorted(cm.graph.successors(rel)), limit)
    lines += _group("tests that import it", [f for f in importers if is_test_path(f)], limit)
    sites = message_sites(cm)
    mine = {(topic, broker, role) for topic, broker, role, path, _ in sites if path == rel}
    peers = sorted({f"{topic}: {role} in {path}:{line}" for topic, broker, role, path, line in sites
                    for t, b, r in mine if (t, b) == (topic, broker) and r != role and path != rel})
    if peers:
        lines += _group("linked through messages", peers, limit)
    lines.append("Static imports only: dynamic lookups and string references are missing, so grep before concluding.")
    return "\n".join(lines)

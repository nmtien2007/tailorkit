"""Architecture hints from directory names only (SPEC 3.1; import analysis is v2).

confidence = matched markers / total markers, capped at 0.9. Never `confirmed`.
"""
from __future__ import annotations

from pathlib import PurePosixPath

CONFIDENCE_CAP = 0.9
STYLE_THRESHOLD = 0.5
TIE_MARGIN = 0.1

# marker = set of alternative directory names; a marker matches if any alternative exists.
STYLE_PATTERNS: dict[str, list[frozenset[str]]] = {
    "clean": [frozenset({"domain"}), frozenset({"application", "usecases", "use-cases", "use_cases"}),
              frozenset({"infrastructure"}), frozenset({"presentation", "interfaces", "api", "web"})],
    "layered": [frozenset({"controllers", "controller"}), frozenset({"services", "service"}),
                frozenset({"repositories", "repository", "dao"}), frozenset({"models", "entities", "entity"})],
    "hexagonal": [frozenset({"ports"}), frozenset({"adapters"}), frozenset({"domain", "core"})],
    "mvc": [frozenset({"models", "model"}), frozenset({"views", "view", "templates"}), frozenset({"controllers", "controller"})],
}
DDD_MARKERS: list[frozenset[str]] = [
    frozenset({"aggregates", "aggregate"}), frozenset({"valueobjects", "value-objects", "value_objects", "value-object"}),
    frozenset({"domain-events", "domainevents", "domain_events", "events"}), frozenset({"entities", "entity"}),
    frozenset({"repositories", "repository"}), frozenset({"bounded-contexts", "boundedcontexts", "contexts"}),
]
CONTEXT_PARENTS = frozenset({"bounded-contexts", "boundedcontexts", "contexts"})


def _score(markers: list[frozenset[str]], names: set[str]) -> tuple[float, list[str]]:
    hit = [sorted(m & names)[0] for m in markers if m & names]
    return min(len(hit) / len(markers), CONFIDENCE_CAP), hit


def _sourced(value: str, confidence: float, hit: list[str]) -> dict:
    return {"value": value, "source": "detected", "confidence": round(confidence, 2),
            "evidence": ["dirs: " + "+".join(hit)]}


def detect(dirs: list[str]) -> tuple[dict, list[str]]:
    """Return (architecture dict, warnings)."""
    names = {PurePosixPath(d).name.lower() for d in dirs}
    warnings: list[str] = []
    arch: dict = {}
    scored = sorted(
        ((s, style, hit) for style, markers in STYLE_PATTERNS.items() for s, hit in [_score(markers, names)]),
        key=lambda t: (-t[0], t[1]),
    )
    strong = [t for t in scored if t[0] >= STYLE_THRESHOLD]
    if len(strong) >= 2 and strong[0][0] - strong[1][0] < TIE_MARGIN:
        warnings.append(
            "ambiguous architecture style: " + " vs ".join(f"{st} ({sc:.2f})" for sc, st, _ in strong[:2])
            + " - ask the user (SPEC 3.8)"
        )
    elif strong:
        sc, style, hit = strong[0]
        arch["style"] = _sourced(style, sc, hit)
    sc, hit = _score(DDD_MARKERS, names)
    if sc >= 0.4:
        arch["ddd"] = _sourced("partial", sc, hit)
    contexts = _bounded_contexts(dirs)
    if contexts:
        arch["boundedContexts"] = contexts
    return arch, warnings


def _bounded_contexts(dirs: list[str]) -> list[dict]:
    dir_set = set(dirs)
    out: dict[str, str] = {}
    for d in dirs:
        p = PurePosixPath(d)
        if p.parent.name.lower() in CONTEXT_PARENTS and p.parent != p:
            out[d] = p.name
    if not out:
        # modules that each own a `domain` directory: src/<ctx>/domain
        for d in dirs:
            p = PurePosixPath(d)
            if p.name.lower() == "domain" and len(p.parts) >= 2 and str(p.parent) in dir_set and len(p.parts) <= 3:
                out[str(p.parent)] = p.parent.name
    if len(out) < 2:
        return []
    return [{"name": n, "path": p} for p, n in sorted(out.items())]

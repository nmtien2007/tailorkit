"""Build the dependency graph (networkx) and derive hotspots, modules, entry points and cycles."""
from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass, field
from itertools import islice
from pathlib import Path, PurePosixPath
from typing import Any

import networkx as nx

from ..scanner.options import ScanOptions
from ..scanner.safefs import SafeRoot
from .extract import (EXTRACTOR_VERSION, FileSymbols, available_languages, extract_source, grammar_key)
from .resolve import Resolver

MAX_PARSE_BYTES = 500_000
MAX_PARSE_FILES = 5_000
MAX_CYCLE_LENGTH = 6
MAX_CYCLES_SCANNED = 200
ENTRY_STEMS = {"main", "cli", "index", "app", "server", "program", "manage", "__main__", "startup"}
TEST_HINTS = ("test", "tests", "__tests__", "spec", "specs")


@dataclass
class CodebaseMap:
    files: dict[str, FileSymbols] = field(default_factory=dict)
    graph: nx.DiGraph = field(default_factory=nx.DiGraph)
    hotspots: list[tuple[str, float]] = field(default_factory=list)
    modules: list[dict] = field(default_factory=list)
    module_edges: list[tuple[str, str, int]] = field(default_factory=list)
    entry_points: list[str] = field(default_factory=list)
    cycles: list[list[str]] = field(default_factory=list)
    languages: dict[str, int] = field(default_factory=dict)
    unsupported: dict[str, int] = field(default_factory=dict)
    external_imports: int = 0
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "modules": self.modules,
            "edges": sorted(self.graph.edges()),
            "entryPoints": self.entry_points,
            "hotspots": [{"file": f, "score": round(s, 5)} for f, s in self.hotspots],
            "cycles": self.cycles,
            "languages": self.languages,
            "unsupported": self.unsupported,
        }


def pagerank(g: nx.DiGraph, damping: float = 0.85, iters: int = 60) -> dict[str, float]:
    """Deterministic power iteration (no numpy). Rank flows along importer -> imported edges."""
    nodes = sorted(g.nodes)
    n = len(nodes)
    if n == 0:
        return {}
    rank = dict.fromkeys(nodes, 1.0 / n)
    for _ in range(iters):
        dangling = sum(rank[v] for v in nodes if g.out_degree(v) == 0)
        nxt = dict.fromkeys(nodes, (1.0 - damping) / n + damping * dangling / n)
        for v in nodes:
            outs = sorted(g.successors(v))
            if outs:
                share = damping * rank[v] / len(outs)
                for w in outs:
                    nxt[w] += share
        delta = sum(abs(nxt[v] - rank[v]) for v in nodes)
        rank = nxt
        if delta < 1e-9:
            break
    return rank


def is_test_path(rel: str) -> bool:
    parts = PurePosixPath(rel.lower()).parts
    name = parts[-1]
    return (any(p in TEST_HINTS for p in parts[:-1]) or name.startswith("test_") or name.endswith(("_test.py", "_test.go"))
            or ".test." in name or ".spec." in name or name.endswith(("tests.cs", "test.java", "tests.java")))


def module_of(rel: str, depth: int = 2) -> str:
    parts = list(PurePosixPath(rel).parent.parts)
    if parts and parts[0] in ("src", "lib", "app", "source"):
        parts = parts[1:] or parts
    return "/".join(parts[:depth]) or "."


class _Cache:
    """Content-hash cache that lives in the tool's own directory, never in the project."""

    def __init__(self, directory: Path | None):
        self.dir = directory
        if directory is not None:
            directory.mkdir(parents=True, exist_ok=True)

    def _key(self, key: str, source: bytes) -> Path | None:
        if self.dir is None:
            return None
        return self.dir / (hashlib.sha256(f"{EXTRACTOR_VERSION}:{key}:".encode() + source).hexdigest() + ".json")

    def get(self, rel: str, key: str, source: bytes) -> FileSymbols | None:
        p = self._key(key, source)
        if p and p.is_file():
            try:
                return FileSymbols.from_cache(rel, json.loads(p.read_text(encoding="utf-8")))
            except (OSError, ValueError, KeyError, TypeError):
                return None
        return None

    def put(self, key: str, source: bytes, fs: FileSymbols) -> None:
        p = self._key(key, source)
        if p:
            try:
                p.write_text(json.dumps(fs.to_cache()), encoding="utf-8")
            except OSError:
                pass


def default_cache_dir() -> Path:
    base = os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
    return Path(base) / "tailorkit" / "codemap"


def _select_candidates(walked: Any, cm: CodebaseMap) -> list[str]:
    """Source files worth parsing; files in a language without a usable grammar are only counted."""
    usable = set(available_languages())
    candidates: list[str] = []
    for f in sorted(walked.files, key=lambda f: f.rel):
        key = grammar_key(f.rel)
        if key is None:
            continue
        if key not in usable:
            cm.unsupported[key] = cm.unsupported.get(key, 0) + 1
        elif 0 < f.size <= MAX_PARSE_BYTES:
            candidates.append(f.rel)
    if len(candidates) > MAX_PARSE_FILES:
        cm.warnings.append(f"codebase map sampled: {MAX_PARSE_FILES} of {len(candidates)} source files parsed")
        candidates = candidates[:MAX_PARSE_FILES]
    return candidates


def _extract_files(safe: SafeRoot, candidates: list[str], cache: _Cache, cm: CodebaseMap) -> None:
    for rel in candidates:
        key = grammar_key(rel)
        text = safe.read_text(rel, MAX_PARSE_BYTES)  # re-checks secret path / escapes / binary
        if text is None:
            continue
        source = text.encode("utf-8")
        symbols = cache.get(rel, key, source)
        if symbols is None:
            symbols = extract_source(rel, key, source)
            if symbols is None:
                continue
            cache.put(key, source, symbols)
        cm.files[rel] = symbols
        cm.languages[symbols.language] = cm.languages.get(symbols.language, 0) + 1


def _build_graph(cm: CodebaseMap) -> nx.DiGraph:
    """File -> imported file edges; imports that resolve to nothing (and are not speculative) count as external."""
    graph = nx.DiGraph()
    graph.add_nodes_from(sorted(cm.files))
    resolver = Resolver(cm.files)
    for rel in sorted(cm.files):
        for spec in cm.files[rel].imports:
            speculative = spec.startswith("?")
            targets = resolver.resolve(rel, spec.lstrip("?"))
            if not targets and not speculative:
                cm.external_imports += 1
            for target in targets:
                graph.add_edge(rel, target)
    return graph


def _find_cycles(graph: nx.DiGraph) -> list[list[str]]:
    cycles = {tuple(_rotate(c)) for c in islice(nx.simple_cycles(graph, length_bound=MAX_CYCLE_LENGTH), MAX_CYCLES_SCANNED)}
    return [list(c) for c in sorted(cycles, key=lambda c: (len(c), c))]


def _summarize_modules(cm: CodebaseMap, prod: nx.DiGraph) -> None:
    groups: dict[str, list[str]] = {}
    for rel in sorted(cm.files):
        groups.setdefault(module_of(rel), []).append(rel)
    cm.modules = [{"name": name, "files": len(files), "symbols": sum(len(cm.files[f].defs) for f in files)}
                  for name, files in sorted(groups.items())]
    counts: dict[tuple[str, str], int] = {}
    for a, b in prod.edges:
        pair = (module_of(a), module_of(b))
        if pair[0] != pair[1]:
            counts[pair] = counts.get(pair, 0) + 1
    cm.module_edges = sorted(((a, b, c) for (a, b), c in counts.items()), key=lambda e: (-e[2], e[0], e[1]))


def _analyze(cm: CodebaseMap) -> None:
    """Hotspots, entry points, cycles and modules, all computed on production code (tests excluded)."""
    prod = cm.graph.subgraph([n for n in cm.graph if not is_test_path(n)]).copy()
    rank = pagerank(prod)
    cm.hotspots = sorted(((n, r) for n, r in rank.items() if prod.in_degree(n) > 0), key=lambda x: (-x[1], x[0]))
    cm.entry_points = sorted(n for n in prod if PurePosixPath(n).stem.lower() in ENTRY_STEMS and prod.in_degree(n) == 0)
    cm.cycles = _find_cycles(prod)
    _summarize_modules(cm, prod)


def build_map(root: str | os.PathLike[str], options: ScanOptions | None = None, cache_dir: Path | None = None) -> CodebaseMap:
    safe = SafeRoot(root, options)  # walk() already skips secret files, ignored dirs, links outside root
    walked = safe.walk()
    cm = CodebaseMap(warnings=list(walked.warnings))
    _extract_files(safe, _select_candidates(walked, cm), _Cache(cache_dir), cm)
    if walked.sampled:
        cm.warnings.append("file walk was truncated; map is partial")
    cm.graph = _build_graph(cm)
    _analyze(cm)
    return cm


def _rotate(cycle: list[str]) -> list[str]:
    i = cycle.index(min(cycle))
    return cycle[i:] + cycle[:i]

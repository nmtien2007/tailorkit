"""Build the dependency graph (networkx) and derive hotspots, modules, entry points and cycles."""
from __future__ import annotations

import hashlib
import json
import os
import re
from dataclasses import dataclass, field, replace
from itertools import islice
from pathlib import Path, PurePosixPath
from typing import Any

import networkx as nx

from ..maptool import TOOL_DIR
from ..scanner.options import ScanOptions
from ..scanner.safefs import SafeRoot
from .config import load_settings, lookup, resolve_placeholder
from .extract import EXTRACTOR_VERSION, FileSymbols, available_languages, extract_source, grammar_key
from .messaging import canonical
from .resolve import Resolver
from .services import Service, detect_services, service_index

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
    service_defs: list[Service] = field(default_factory=list)
    services: list[dict] = field(default_factory=list)
    service_edges: list[tuple[str, str, int]] = field(default_factory=list)
    channels: list[dict] = field(default_factory=list)
    message_flows: list[tuple[str, str, str]] = field(default_factory=list)
    unresolved_messages: int = 0
    http_flows: list[tuple[str, str, int]] = field(default_factory=list)  # (caller service, callee service, call sites)
    entry_points: list[str] = field(default_factory=list)
    cycles: list[list[str]] = field(default_factory=list)
    languages: dict[str, int] = field(default_factory=dict)
    unsupported: dict[str, int] = field(default_factory=dict)
    external_imports: int = 0
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "modules": self.modules,
            "services": self.services,
            "serviceEdges": [list(e) for e in self.service_edges],
            "channels": self.channels,
            "messageFlows": [list(f) for f in self.message_flows],
            "httpFlows": [list(f) for f in self.http_flows],
            "unresolvedMessages": self.unresolved_messages,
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
        # the shipped refresh tool is not part of the project's own code
        if key is None or f.rel.startswith((TOOL_DIR + "/", "tools/codemap/")):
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
    resolver = Resolver(cm.files, service_index(cm.service_defs))
    for rel in sorted(cm.files):
        for spec in cm.files[rel].imports:
            speculative = spec.startswith("?")
            targets = resolver.resolve(rel, spec.lstrip("?"))
            if not targets and not speculative:
                cm.external_imports += 1
            for target in targets:
                graph.add_edge(rel, target)
    return graph


def _resolve_refs(cm: CodebaseMap, settings: dict[str | None, dict[str, str]]) -> None:
    """Resolve topic references: constants in imported files / the same service, then service settings and ${placeholders}."""
    service_of = service_index(cm.service_defs)
    for rel in sorted(cm.files):
        fs = cm.files[rel]
        if not any((m.ref and not m.topic) or m.topic.startswith("${") for m in fs.messages):
            continue
        near = [cm.files[n].consts for n in sorted(cm.graph.successors(rel))]
        mine = service_of(rel)
        wide = [f.consts for r, f in sorted(cm.files.items()) if r != rel and (mine is None or service_of(r) == mine)]
        out = []
        for m in fs.messages:
            if m.ref and not m.topic:
                topic = next((c[m.ref] for c in near if m.ref in c), None)
                if topic is None:
                    values = {c[m.ref] for c in wide if m.ref in c}
                    topic = next(iter(values)) if len(values) == 1 else None
                if topic is None:
                    topic = lookup(settings, mine, m.ref)
                if topic:
                    m = replace(m, topic=topic)
            elif m.topic.startswith("${"):
                m = replace(m, topic=resolve_placeholder(settings, mine, m.topic) or "")
            out.append(m)
        fs.messages = out


_WILDCARD = re.compile(r"[*#>]")


def _matches(pattern: str, topic: str) -> bool:
    if pattern == topic:
        return True
    if not _WILDCARD.search(pattern):
        return False
    rx = "".join(".+" if c in "#>" else "[^.]+" if c == "*" else re.escape(c) for c in pattern)
    return re.fullmatch(rx, topic) is not None


def _compatible(a: str, b: str) -> bool:
    return a == b or "nest" in (a, b)


def _build_channels(cm: CodebaseMap) -> None:
    """Group publish/consume sites per topic; actors are services (or modules when no services were detected)."""
    service_of = service_index(cm.service_defs)
    chans: dict[str, dict] = {}
    for rel in sorted(cm.files):
        actor = service_of(rel) or module_of(rel)
        for m in cm.files[rel].messages:
            if not m.topic:
                cm.unresolved_messages += 1
                continue
            if is_test_path(rel):
                continue
            topic = canonical(m.broker, m.topic)
            c = chans.setdefault(topic, {"topic": topic, "brokers": set(), "producers": {}, "consumers": {}})
            c["brokers"].add(m.broker)
            side = c["producers" if m.role == "publish" else "consumers"]
            side.setdefault(actor, f"{rel}:{m.line}")
    cm.channels = [{"topic": t, "brokers": sorted(c["brokers"]), "producers": sorted(c["producers"]),
                    "consumers": sorted(c["consumers"]), "sites": sorted({*c["producers"].values(), *c["consumers"].values()})[:4]}
                   for t, c in sorted(chans.items())]
    flows: set[tuple[str, str, str]] = set()
    for pc in cm.channels:
        for cc in cm.channels:
            if _matches(cc["topic"], pc["topic"]) and any(_compatible(a, b) for a in pc["brokers"] for b in cc["brokers"]):
                flows.update((p, c, cc["topic"]) for p in pc["producers"] for c in cc["consumers"] if p != c)
    cm.message_flows = sorted(flows)


def service_channels(cm: CodebaseMap) -> list[dict]:
    """Channels as seen between services, or between modules when the project has no services.
    Wildcard subscriptions are folded into the published topics they match."""
    names = {s.name for s in cm.service_defs} or {a for c in cm.channels for a in (*c["producers"], *c["consumers"])}
    views = {c["topic"]: {**c, "consumers": set(c["consumers"]), "sites": list(c["sites"])} for c in cm.channels}
    folded: set[str] = set()
    for pattern in cm.channels:
        if pattern["producers"] or not _WILDCARD.search(pattern["topic"]):
            continue
        for c in cm.channels:
            if c["producers"] and _matches(pattern["topic"], c["topic"]) and any(
                    _compatible(a, b) for a in c["brokers"] for b in pattern["brokers"]):
                views[c["topic"]]["consumers"].update(pattern["consumers"])
                views[c["topic"]]["sites"] += pattern["sites"]
                folded.add(pattern["topic"])
    out = []
    for topic, c in views.items():
        producers = [p for p in c["producers"] if p in names]
        consumers = sorted(n for n in c["consumers"] if n in names)
        if topic not in folded and (producers or consumers):
            out.append({**c, "producers": producers, "consumers": consumers, "sites": sorted(set(c["sites"]))[:8]})
    return out


def message_sites(cm: CodebaseMap) -> list[tuple[str, str, str, str, int]]:
    """Every resolved publish and consume call as (topic, broker, role, file, line), for the call graph.
    A wildcard subscription is listed under each published topic it matches."""
    sites = [(canonical(m.broker, m.topic), m.broker, m.role, rel, m.line)
             for rel, fs in sorted(cm.files.items()) if not is_test_path(rel) for m in fs.messages if m.topic]
    published = {(topic, broker) for topic, broker, role, _, _ in sites if role == "publish"}
    out: list[tuple[str, str, str, str, int]] = []
    for topic, broker, role, rel, line in sites:
        matched = [t for t, b in sorted(published) if role == "consume" and _WILDCARD.search(topic)
                   and _compatible(b, broker) and _matches(topic, t)]
        out += [(t, broker, role, rel, line) for t in matched or [topic]]
    return out


def _build_http_flows(cm: CodebaseMap) -> None:
    """Literal `http://<service-name>/...` URLs become caller -> callee edges between detected services."""
    if not cm.service_defs:
        return
    names = {s.name for s in cm.service_defs}
    service_of = service_index(cm.service_defs)
    counts: dict[tuple[str, str], int] = {}
    for rel, fs in sorted(cm.files.items()):
        caller = service_of(rel)
        if caller is None or is_test_path(rel):
            continue
        for host, _ in fs.http:
            if host in names and host != caller:
                counts[(caller, host)] = counts.get((caller, host), 0) + 1
    cm.http_flows = sorted((a, b, n) for (a, b), n in counts.items())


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


def _summarize_services(cm: CodebaseMap, prod: nx.DiGraph) -> None:
    """Per-service size, entry points and the (shared-code) edges between services."""
    service_of = service_index(cm.service_defs)
    for svc in cm.service_defs:
        files = sorted(f for f in cm.files if service_of(f) == svc.name)
        langs = sorted({cm.files[f].language for f in files})
        entries = [f for f in files if PurePosixPath(f).stem.lower() in ENTRY_STEMS and not is_test_path(f)]
        cm.services.append({"name": svc.name, "root": svc.root, "files": len(files), "languages": langs,
                            "entryPoints": entries[:3]})
    counts: dict[tuple[str, str], int] = {}
    for a, b in prod.edges:
        pair = (service_of(a), service_of(b))
        if pair[0] and pair[1] and pair[0] != pair[1]:
            counts[pair] = counts.get(pair, 0) + 1
    cm.service_edges = sorted(((a, b, c) for (a, b), c in counts.items()), key=lambda e: (-e[2], e[0], e[1]))


def _analyze(cm: CodebaseMap) -> None:
    """Hotspots, entry points, cycles and modules, all computed on production code (tests excluded)."""
    prod = cm.graph.subgraph([n for n in cm.graph if not is_test_path(n)]).copy()
    rank = pagerank(prod)
    cm.hotspots = sorted(((n, r) for n, r in rank.items() if prod.in_degree(n) > 0), key=lambda x: (-x[1], x[0]))
    cm.entry_points = sorted(n for n in prod if PurePosixPath(n).stem.lower() in ENTRY_STEMS and prod.in_degree(n) == 0)
    cm.cycles = _find_cycles(prod)
    _summarize_modules(cm, prod)
    _summarize_services(cm, prod)


def build_map(root: str | os.PathLike[str], options: ScanOptions | None = None, cache_dir: Path | None = None) -> CodebaseMap:
    safe = SafeRoot(root, options)  # walk() already skips secret files, ignored dirs, links outside root
    walked = safe.walk()
    cm = CodebaseMap(warnings=list(walked.warnings))
    _extract_files(safe, _select_candidates(walked, cm), _Cache(cache_dir), cm)
    if walked.sampled:
        cm.warnings.append("file walk was truncated; map is partial")
    cm.service_defs = detect_services(safe, [f.rel for f in walked.files])
    cm.graph = _build_graph(cm)
    _resolve_refs(cm, load_settings(safe, [f.rel for f in walked.files], cm.service_defs, service_index(cm.service_defs)))
    _build_channels(cm)
    _build_http_flows(cm)
    _analyze(cm)
    return cm


def _rotate(cycle: list[str]) -> list[str]:
    i = cycle.index(min(cycle))
    return cycle[i:] + cycle[:i]

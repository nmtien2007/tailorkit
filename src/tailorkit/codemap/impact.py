"""Prototype: which existing files does a not-yet-written function or feature relate to?

  python -m tailorkit.codemap.impact "message queue topic" --like kafka

The caller (usually an agent) turns the request into keywords, in the languages the code and its commit
messages use. Files whose names match are the anchors; the suggestions also come from the import graph, git
history (files changed together, and commit messages about the same thing), file contents and mentions of a
similar, existing thing (--like). Every suggestion carries its reasons and still has to be checked in the code."""
from __future__ import annotations

import argparse
import math
import re
import subprocess
import sys
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from ..scanner.safefs import SafeRoot
from .builder import CodebaseMap, build_map, default_cache_dir

SIGNALS = ("match", "graph", "cochange", "content", "history", "like")
ANCHORS = 3
MAX_NEIGHBORS = 8  # per anchor and direction, so a hub file cannot pull in the whole repo
MAX_COMMIT_FILES = 30  # larger commits (initial import, mass reformat) say little about what belongs together
MAX_COMMITS = 1000
MAX_SIBLINGS = 10
MAX_TEXT_BYTES = 500_000
_RRF_K = 10
_GENERATED = re.compile(r"(^|/)(webui/assets|dist|build|node_modules)/|\.(png|jpe?g|gif|ico|lock)$|package-lock\.json$")
_CAMEL = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")
_WORDS = re.compile(r"[^\W\d_]+|\d+")  # any alphabet, not only ASCII
# what Tailorkit itself installs: it describes the project, it is not part of it
_TOOLKIT = (".claude/", ".agents/", ".tailorkit/", "code_graph/", "docs/ai/", "tools/codemap/")
_STOP = frozenset("a an and for in of on the to with add new more support function self cls py ts tsx js".split())


@dataclass
class Suggestion:
    file: str
    score: float = 0.0
    reasons: list[str] = field(default_factory=list)


def tokens(text: str) -> list[str]:
    """Words of identifiers and paths: `cancelOrder_v2` -> cancel, order, v, 2. Plurals are folded."""
    words = (w.lower() for w in _WORDS.findall(_CAMEL.sub(" ", unicodedata.normalize("NFC", text))))
    return [w[:-1] if len(w) > 3 and w.endswith("s") else w for w in words if w not in _STOP]


def bm25(docs: dict[str, list[str]], query: list[str], k1: float = 1.5, b: float = 0.75) -> list[tuple[str, float, list[str]]]:
    """(doc, score, matched words), best first; docs without a match are left out."""
    if not docs:
        return []
    mean = sum(map(len, docs.values())) / len(docs) or 1.0
    seen_in = Counter(w for words in docs.values() for w in set(words))
    out = []
    for name, words in docs.items():
        counts = Counter(words)
        hits = [w for w in dict.fromkeys(query) if counts[w]]
        score = sum(math.log(1 + (len(docs) - seen_in[w] + 0.5) / (seen_in[w] + 0.5))
                    * counts[w] * (k1 + 1) / (counts[w] + k1 * (1 - b + b * len(words) / mean)) for w in hits)
        if hits:
            out.append((name, score, hits))
    return sorted(out, key=lambda x: (-x[1], x[0]))


def _documents(cm: CodebaseMap) -> dict[str, list[str]]:
    """One document per source file: its path, definitions, signatures and message topics."""
    return {rel: tokens(" ".join([rel, *(d.signature for d in fs.defs), *(m.topic for m in fs.messages)]))
            for rel, fs in cm.files.items() if not _GENERATED.search(rel) and not rel.startswith(_TOOLKIT)}


def _neighbors(cm: CodebaseMap, anchors: list[str]) -> list[tuple[str, str]]:
    """Files that import an anchor or are imported by it. The most specific (least connected) come first."""
    found: dict[str, tuple[int, int, str]] = {}
    for i, anchor in enumerate(anchors):
        if anchor not in cm.graph:
            continue
        for label, others in (("imports", cm.graph.predecessors(anchor)), ("imported by", cm.graph.successors(anchor))):
            own = (n for n in others if not n.startswith(_TOOLKIT))
            for other in sorted(own, key=lambda n: (cm.graph.degree(n), n))[:MAX_NEIGHBORS]:
                rank = (i, cm.graph.degree(other), f"{label} {anchor}")
                found[other] = min(found.get(other, rank), rank)
    return [(f, why) for f, (_, _, why) in sorted(found.items(), key=lambda x: (x[1][0], x[1][1], x[0]))]


def commits(root: str, rev: str = "HEAD") -> list[tuple[str, list[str]]]:
    """(subject, files) of each past commit; empty when there is no git repository."""
    cmd = ["git", "-C", root, "-c", "core.quotepath=off", "log", "--no-merges", "--relative",
           f"--max-count={MAX_COMMITS}", "--name-only", "--pretty=format:%x00%s", rev, "--"]
    try:
        done = subprocess.run(cmd, capture_output=True, encoding="utf-8", errors="replace", timeout=60, check=True)
    except (OSError, subprocess.SubprocessError):
        return []
    blocks = (block.strip().split("\n") for block in done.stdout.split("\0"))
    return [(subject, files) for subject, *rest in blocks if (files := [f for f in rest if f])]


def cochanged(history: list[list[str]], anchors: list[str], present: set[str]) -> list[tuple[str, str]]:
    """Files committed together with an anchor, weighted down for big commits and for files that change all the time."""
    total: Counter[str] = Counter()
    weight: dict[str, float] = defaultdict(float)
    together: Counter[tuple[str, str]] = Counter()
    for files in history:
        if len(files) > MAX_COMMIT_FILES:
            continue
        total.update(files)
        for i, anchor in enumerate(anchors):
            if anchor not in files:
                continue
            for other in files:
                if other != anchor:
                    weight[other] += 1 / (len(files) - 1) / (i + 1)
                    together[(other, anchor)] += 1
    out = []
    for f in sorted(weight, key=lambda f: (-weight[f] / math.sqrt(total[f]), f)):
        if f in present and not _GENERATED.search(f):
            anchor = max(anchors, key=lambda a: together[(f, a)])
            out.append((f, f"changed with {anchor} in {together[(f, anchor)]} commit(s)"))
    return out


def contents(safe: SafeRoot, files: list[str]) -> dict[str, list[str]]:
    """One document per text file, code or not: comments, docstrings and config hold words that names do not."""
    return {rel: tokens(f"{rel} {safe.read_text(rel, MAX_TEXT_BYTES) or ''}") for rel in files if not _GENERATED.search(rel)}


def subjects(history: list[tuple[str, list[str]]], present: set[str]) -> dict[str, list[str]]:
    """One document per file: the subjects of the commits that touched it."""
    docs: dict[str, list[str]] = defaultdict(list)
    for subject, files in history:
        if len(files) <= MAX_COMMIT_FILES:
            words = tokens(subject)
            for f in files:
                if f in present and not _GENERATED.search(f):
                    docs[f] += words
    return docs


def mentions(safe: SafeRoot, files: list[str], like: str) -> list[tuple[str, str]]:
    """Files naming an existing, similar thing: the places a new sibling of it probably has to be added too."""
    # only the name ignores case: the boundaries must still see it, so that `kafka` is found in KafkaProducer
    whole = re.compile(rf"(?<![A-Za-z0-9])(?i:{re.escape(like)})(?![a-z0-9])")
    # and with camelCase taken apart, for useKafka
    part = re.compile(rf"(?<![A-Za-z0-9]){re.escape(_CAMEL.sub(' ', like))}(?![a-z0-9])", re.IGNORECASE)

    def wanted(text: str) -> bool:
        return bool(whole.search(text) or part.search(_CAMEL.sub(" ", text)))

    found = []
    for rel in files:
        if _GENERATED.search(rel):
            continue
        text = safe.read_text(rel, MAX_TEXT_BYTES) or ""
        in_path = wanted(rel)
        lines = [n for n, line in enumerate(text.splitlines(), 1) if wanted(line)]
        if in_path or lines:
            where = f"line {lines[0]}, {len(lines)} line(s)" if lines else "in its name"
            found.append((not in_path, -len(lines), rel, f"mentions '{like}' ({where})"))
    return [(rel, why) for _, _, rel, why in sorted(found)]


def suggest(root: str, query: str, like: str = "", limit: int = 12, rev: str = "HEAD",
            signals: tuple[str, ...] = SIGNALS) -> list[Suggestion]:
    """Merge the ranked lists of each signal (reciprocal rank fusion): agreement between signals beats one high rank.

    Query files, grammars and config can only ever be found by `like`, so they would always lose that merge.
    The best of those left out are appended after the first `limit` suggestions."""
    cm = build_map(root, cache_dir=default_cache_dir())
    safe = SafeRoot(root)
    files = [f.rel for f in safe.walk().files if not f.rel.startswith(_TOOLKIT)]
    matched = bm25(_documents(cm), tokens(f"{query} {like}"))
    anchors = [name for name, _, _ in matched[:ANCHORS]]
    history = commits(root, rev) if {"cochange", "history"} & set(signals) else []
    words = tokens(f"{query} {like}")
    ranked = {
        "match": [(f, f"matches {', '.join(hits)}") for f, _, hits in matched],
        "graph": _neighbors(cm, anchors),
        "cochange": cochanged([changed for _, changed in history], anchors, set(files)) if "cochange" in signals else [],
        "content": [(f, f"contains {', '.join(hits[:5])}") for f, _, hits in bm25(contents(safe, files), words)]
        if "content" in signals else [],
        "history": [(f, f"past commits mention {', '.join(hits[:5])}") for f, _, hits in bm25(subjects(history, set(files)), words)]
        if "history" in signals else [],
        "like": mentions(safe, files, like) if like else [],
    }
    out: dict[str, Suggestion] = {}
    for name in signals:
        for position, (rel, why) in enumerate(ranked[name][:limit * 2]):
            s = out.setdefault(rel, Suggestion(rel))
            s.score += 1 / (_RRF_K + position)
            s.reasons.append(why)
    top = sorted(out.values(), key=lambda s: (-s.score, s.file))[:limit]
    listed = {s.file for s in top}
    rest = [(rel, why) for rel, why in ranked["like"] if rel not in listed]
    return top + [out.get(rel) or Suggestion(rel, reasons=[why]) for rel, why in rest[:MAX_SIBLINGS]]


def render_suggestions(found: list[Suggestion]) -> str:
    if not found:
        return "nothing matched: try other keywords, synonyms, or --like"
    lines = [f"{s.file}\n    {'; '.join(s.reasons[:3])}" for s in found]
    return "\n".join([*lines, "A starting point, not the full list: open these, then search further."])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("query", help="keywords and synonyms describing what is to be added")
    parser.add_argument("--like", default="", help="name of an existing thing the new one resembles, e.g. go or kafka")
    parser.add_argument("--root", default=".")
    parser.add_argument("--limit", type=int, default=12)
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")  # a Windows pipe defaults to a code page that lacks most alphabets
    print(render_suggestions(suggest(args.root, args.query, args.like, args.limit)))


if __name__ == "__main__":
    main()

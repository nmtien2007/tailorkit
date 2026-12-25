"""Resolve import strings to project files. Unresolvable (external) imports yield no edge."""
from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable
from pathlib import PurePosixPath

from .extract import FileSymbols

_JS_EXTS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts")


def _norm(parts: list[str]) -> list[str] | None:
    out: list[str] = []
    for p in parts:
        if p in ("", "."):
            continue
        if p == "..":
            if not out:
                return None
            out.pop()
        else:
            out.append(p)
    return out


class Resolver:
    def __init__(self, files: dict[str, FileSymbols], service_of: Callable[[str], str | None] | None = None):
        self.files = files
        self.service_of = service_of or (lambda _rel: None)
        self.paths = set(files)
        self.py_index: dict[tuple[str, ...], list[str]] = defaultdict(list)
        self.dir_index: dict[str, list[str]] = defaultdict(list)
        self.ns_index: dict[str, list[str]] = defaultdict(list)
        self.java_index: dict[tuple[str, ...], list[str]] = defaultdict(list)
        for rel, fs in sorted(files.items()):
            p = PurePosixPath(rel)
            parts = list(p.with_suffix("").parts)
            if fs.language == "python":
                if parts[-1] == "__init__":
                    parts = parts[:-1]
                for i in range(len(parts)):
                    self.py_index[tuple(parts[i:])].append(rel)
            elif fs.language == "java":
                for i in range(len(parts)):
                    self.java_index[tuple(parts[i:])].append(rel)
            elif fs.language == "go":
                self.dir_index[str(p.parent)].append(rel)
            elif fs.language == "csharp":
                for ns in fs.namespaces:
                    self.ns_index[ns].append(rel)

    def _scope(self, src: str, cands: list[str]) -> list[str]:
        """Inside a service only that service's files and shared (service-less) files are importable."""
        mine = self.service_of(src)
        return cands if mine is None else [c for c in cands if self.service_of(c) in (None, mine)]

    def resolve(self, src: str, spec: str) -> list[str]:
        lang = self.files[src].language
        found = getattr(self, f"_{lang}", lambda *_: [])(src, spec)
        return sorted({f for f in found if f != src})

    # -- python --------------------------------------------------------------------------------
    def _python(self, src: str, spec: str) -> list[str]:
        if spec.startswith("."):
            dots = len(spec) - len(spec.lstrip("."))
            base = list(PurePosixPath(src).parent.parts)
            if dots > 1:
                base = base[: len(base) - (dots - 1)] if len(base) >= dots - 1 else []
            rest = [x for x in spec[dots:].split(".") if x]
            if not rest:
                return self._pkg_init(base)
            prefix = "/".join(base) + "/" if base else ""
            cands = [c for c in self._scope(src, self.py_index.get(tuple([*base, *rest]), [])) if c.startswith(prefix)]
            return [min(cands, key=lambda c: (len(c), c))] if cands else []
        cands = self._scope(src, self.py_index.get(tuple(spec.split(".")), []))
        return [self._closest(src, cands)] if cands else []

    def _pkg_init(self, base: list[str]) -> list[str]:
        init = "/".join([*base, "__init__.py"])
        return [init] if init in self.paths else []

    @staticmethod
    def _closest(src: str, cands: list[str]) -> str:
        sp = PurePosixPath(src).parts
        def score(c: str) -> tuple[int, int, str]:
            cp = PurePosixPath(c).parts
            common = 0
            for a, b in zip(sp, cp, strict=False):
                if a != b:
                    break
                common += 1
            return (-common, len(cp), c)
        return min(cands, key=score)

    # -- javascript / typescript ---------------------------------------------------------------
    def _javascript(self, src: str, spec: str) -> list[str]:
        if not spec.startswith("."):
            return []
        parts = _norm([*PurePosixPath(src).parent.parts, *spec.split("/")])
        if parts is None:
            return []
        base = "/".join(parts)
        stem = base.rsplit(".", 1)[0] if base.endswith(_JS_EXTS) else base
        for cand in (base, *(stem + e for e in _JS_EXTS), *(f"{base}/index{e}" for e in _JS_EXTS)):
            if cand in self.paths:
                return [cand]
        return []

    _typescript = _javascript

    # -- java ----------------------------------------------------------------------------------
    def _java(self, src: str, spec: str) -> list[str]:
        parts = [p for p in spec.split(".") if p and p != "*"]
        while parts:
            cands = self._scope(src, self.java_index.get(tuple(parts), []))
            if cands:
                return [self._closest(src, cands)]
            parts.pop()
        return []

    # -- go (package = directory) --------------------------------------------------------------
    def _go(self, src: str, spec: str) -> list[str]:
        parts = spec.split("/")
        for i in range(len(parts)):
            d = "/".join(parts[i:])
            found = [f for f in self._scope(src, self.dir_index.get(d, [])) if not f.endswith("_test.go")]
            if found:
                return found[:12]
        return []

    # -- c# (using namespace -> files declaring it) --------------------------------------------
    def _csharp(self, src: str, spec: str) -> list[str]:
        return self._scope(src, self.ns_index.get(spec, []))[:12]

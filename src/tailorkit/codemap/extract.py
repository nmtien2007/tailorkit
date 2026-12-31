"""Per-file extraction of definitions and imports with tree-sitter (one .scm query per language)."""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from functools import cache
from importlib import import_module
from pathlib import Path, PurePosixPath

from .http import extract_http
from .messaging import Message, extract_messages

EXTRACTOR_VERSION = "6"
QUERY_DIR = Path(__file__).parent / "queries"

# language key -> (grammar module, language function, query file)
_GRAMMARS: dict[str, tuple[str, str, str]] = {
    "python": ("tree_sitter_python", "language", "python"),
    "javascript": ("tree_sitter_javascript", "language", "javascript"),
    "typescript": ("tree_sitter_typescript", "language_typescript", "typescript"),
    "tsx": ("tree_sitter_typescript", "language_tsx", "tsx"),
    "java": ("tree_sitter_java", "language", "java"),
    "go": ("tree_sitter_go", "language", "go"),
    "csharp": ("tree_sitter_c_sharp", "language", "csharp"),
}
_EXT: dict[str, str] = {
    ".py": "python", ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".ts": "typescript", ".mts": "typescript", ".cts": "typescript", ".tsx": "tsx",
    ".java": "java", ".go": "go", ".cs": "csharp",
}
SUPPORTED_LANGUAGES = ("python", "javascript", "typescript", "java", "go", "csharp")
_KINDS = ("class", "interface", "type", "function", "method")
_CONTAINERS = {"class_definition", "class_declaration", "abstract_class_declaration", "interface_declaration",
               "record_declaration", "struct_declaration", "enum_declaration", "class_body"}


@dataclass(frozen=True)
class Definition:
    kind: str
    name: str
    signature: str
    line: int


@dataclass
class FileSymbols:
    path: str
    language: str
    defs: list[Definition] = field(default_factory=list)
    imports: list[str] = field(default_factory=list)
    namespaces: list[str] = field(default_factory=list)
    messages: list[Message] = field(default_factory=list)
    consts: dict[str, str] = field(default_factory=dict)
    http: list[tuple[str, int]] = field(default_factory=list)  # (host, line) of literal URLs with a bare host name

    def to_cache(self) -> dict:
        d = asdict(self)
        d.pop("path")
        return d

    @classmethod
    def from_cache(cls, path: str, data: dict) -> FileSymbols:
        return cls(path, data["language"], [Definition(**d) for d in data["defs"]], data["imports"], data["namespaces"],
                   [Message(**m) for m in data.get("messages", [])], data.get("consts", {}),
                   [(h, n) for h, n in data.get("http", [])])


def grammar_key(rel: str) -> str | None:
    return _EXT.get(PurePosixPath(rel.lower()).suffix)


def language_name(key: str) -> str:
    return "typescript" if key == "tsx" else key


@cache
def _load(key: str):
    """Return (Language, Query) or None when the grammar wheel is missing."""
    from tree_sitter import Language, Query
    mod, fn, qname = _GRAMMARS[key]
    try:
        lang = Language(getattr(import_module(mod), fn)())
    except ImportError:
        return None
    query = Query(lang, (QUERY_DIR / f"{qname}.scm").read_text(encoding="utf-8"))
    return lang, query


def parse(lang, source: bytes):
    """A parser per call: one parser cannot be used by two threads at once (the API serves requests in a thread pool)."""
    from tree_sitter import Parser
    return Parser(lang).parse(source)


def available_languages() -> list[str]:
    return [k for k in _GRAMMARS if _load(k) is not None]


_STR_OR_DEFAULT = re.compile(r"\s*=\s*[^,)]*")


def sanitize_params(text: str) -> str:
    """Parameter list without default values or literals, so no constant/secret value can leak."""
    text = " ".join(text.split())
    text = _STR_OR_DEFAULT.sub("", text)
    if any(c in text for c in "\"'`"):
        return "(…)"
    return text if len(text) <= 80 else text[:77] + "…)"


def _in_container(node) -> bool:
    p = node.parent
    while p is not None:
        if p.type in _CONTAINERS:
            return True
        if p.type in {"function_definition", "function_declaration", "method_definition"}:
            return False
        p = p.parent
    return False


def extract_source(path: str, key: str, source: bytes) -> FileSymbols | None:
    from tree_sitter import QueryCursor
    loaded = _load(key)
    if loaded is None:
        return None
    lang, query = loaded
    tree = parse(lang, source)
    out = FileSymbols(path, language_name(key))
    seen: set[tuple[str, str, int]] = set()
    imports: list[str] = []
    for _, caps in QueryCursor(query).matches(tree.root_node):
        if "fromname" in caps:  # `from pkg import name`: name may be a submodule -> speculative candidate
            mod = caps["frommod"][0].text.decode("utf-8", "replace")
            sep = "" if mod.endswith(".") else "."
            imports.extend("?" + mod + sep + n.text.decode("utf-8", "replace") for n in caps["fromname"])
            continue
        if "import" in caps:
            for n in caps["import"]:
                spec = n.text.decode("utf-8", "replace").strip("\"'`")
                if spec and not spec.strip("."):
                    continue  # bare `from . import x`: edges come from the imported names instead
                imports.append(spec)
            continue
        if "namespace" in caps:
            out.namespaces.extend(n.text.decode("utf-8", "replace") for n in caps["namespace"])
            continue
        kind = next((k for k in _KINDS if k in caps), None)
        if kind is None or "name" not in caps:
            continue
        node, name_node = caps[kind][0], caps["name"][0]
        name = name_node.text.decode("utf-8", "replace")
        if kind == "function" and _in_container(node):
            kind = "method"
        params = sanitize_params(caps["params"][0].text.decode("utf-8", "replace")) if "params" in caps else ""
        line = node.start_point[0] + 1
        if (kind, name, line) in seen:
            continue
        seen.add((kind, name, line))
        out.defs.append(Definition(kind, name, f"{name}{params}", line))
    out.defs.sort(key=lambda d: (d.line, d.name))
    out.imports = sorted(set(imports))
    out.namespaces = sorted(set(out.namespaces))
    out.messages, out.consts = extract_messages(tree.root_node, out.imports)
    out.http = extract_http(tree.root_node)
    return out


def extract_file(path: str, source: bytes) -> FileSymbols | None:
    key = grammar_key(path)
    return extract_source(path, key, source) if key else None

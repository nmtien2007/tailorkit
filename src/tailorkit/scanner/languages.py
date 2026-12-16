"""Extension -> language table and share computation (data, not branching)."""
from __future__ import annotations

from collections import Counter
from pathlib import PurePosixPath

from .safefs import FileInfo, SafeRoot

EXT_LANG: dict[str, str] = {
    ".ts": "typescript", ".tsx": "typescript", ".mts": "typescript", ".cts": "typescript",
    ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".py": "python", ".java": "java", ".kt": "kotlin", ".kts": "kotlin", ".scala": "scala",
    ".cs": "csharp", ".fs": "fsharp", ".vb": "vb", ".go": "go", ".rs": "rust", ".rb": "ruby",
    ".php": "php", ".swift": "swift", ".dart": "dart", ".c": "c", ".h": "c",
    ".cpp": "cpp", ".cc": "cpp", ".hpp": "cpp", ".sql": "sql", ".vue": "vue", ".svelte": "svelte",
    ".sh": "shell", ".ex": "elixir", ".exs": "elixir", ".lua": "lua", ".r": "r",
}
IGNORED_NAME_PARTS = (".min.", ".generated.", ".g.cs", ".designer.cs", ".pb.go", "_pb2.py")
TEST_DIR_HINTS = ("test", "tests", "__tests__", "spec")
MINIFIABLE_SUFFIXES = (".js", ".mjs", ".cjs")
MINIFIED_MIN_CHARS = 5_000
MINIFIED_AVG_LINE = 500   # hand-written code is far below this; bundler output is far above


def is_minified(rel: str, text: str) -> bool:
    """Build output without a telling name (e.g. `assets/index-3fa9.js`), recognised by its very long lines."""
    if not rel.lower().endswith(MINIFIABLE_SUFFIXES) or len(text) < MINIFIED_MIN_CHARS:
        return False
    return len(text) / (text.count("\n") + 1) > MINIFIED_AVG_LINE


def language_of(rel: str) -> str | None:
    name = PurePosixPath(rel).name.lower()
    if any(p in name for p in IGNORED_NAME_PARTS):
        return None
    return EXT_LANG.get(PurePosixPath(name).suffix)


def compute(files: list[FileInfo], root: SafeRoot) -> tuple[list[dict], int, int]:
    """Return (languages with share by bytes, source file count, estimated LOC)."""
    by_lang: Counter[str] = Counter()
    src: list[FileInfo] = []
    for f in files:
        lang = language_of(f.rel)
        if lang and f.size > 0:
            if lang == "javascript" and is_minified(f.rel, root.read_text(f.rel) or ""):
                continue
            by_lang[lang] += f.size
            src.append(f)
    total = sum(by_lang.values())
    langs = [
        {"name": n, "share": round(b / total, 4)}
        for n, b in sorted(by_lang.items(), key=lambda kv: (-kv[1], kv[0]))
    ] if total else []
    # LOC: count newlines in a bounded number of files, extrapolate by byte size.
    counted_bytes = counted_lines = 0
    for f in src[: root.options.max_loc_files]:
        text = root.read_text(f.rel)
        if text is None:
            continue
        counted_bytes += f.size
        counted_lines += text.count("\n") + 1
    total_bytes = sum(f.size for f in src)
    loc = round(counted_lines * (total_bytes / counted_bytes)) if counted_bytes else 0
    return langs, len(src), loc

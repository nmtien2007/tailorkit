"""Standalone copy of the codemap, shipped in the toolkit zip so the map can be refreshed without Tailorkit.

The files are read from this installed package, never duplicated by hand, so the shipped copy
cannot drift from the code that built the first map.
"""
from __future__ import annotations

from pathlib import Path

from ..maptool import REQUIREMENTS_PATH, SCRIPT_PATH, TOOL_DIR

PACKAGE = "tailorkit_map"
_ROOT = Path(__file__).resolve().parent.parent  # the tailorkit package
_SHARED = ("maptool.py", "security.py", "scanner/safefs.py", "scanner/options.py", "scanner/result.py")

REQUIREMENTS = """\
# Dependencies of .claude/tools/codemap/refresh.py. Install once: pip install -r .claude/tools/codemap/requirements.txt
tree-sitter>=0.25
tree-sitter-python>=0.23
tree-sitter-javascript>=0.23
tree-sitter-typescript>=0.23
tree-sitter-java>=0.23
tree-sitter-go>=0.23
tree-sitter-c-sharp>=0.23
networkx>=3.2
pathspec>=0.12
PyYAML>=6.0
"""

SCRIPT = '''\
#!/usr/bin/env python3
"""Rebuild docs/ai/codebase-map.md from the current source. Offline; reads the project, writes only the map.

  python .claude/tools/codemap/refresh.py           update the map if the code changed
  python .claude/tools/codemap/refresh.py --check   exit 1 if the map is out of date (writes nothing)
"""
import argparse
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]  # .claude/tools/codemap/ -> project root
MAP_PATH = ROOT / "docs" / "ai" / "codebase-map.md"
BUDGET_TOKENS = __BUDGET__
sys.path.insert(0, str(HERE))

try:
    from __PACKAGE__.codemap import build_map, render_markdown
    from __PACKAGE__.codemap.builder import default_cache_dir
    from __PACKAGE__.codemap.render import git_commit
except ImportError as exc:
    sys.exit(f"Missing dependency ({exc}). Run once: pip install -r .claude/tools/codemap/requirements.txt")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="only report whether the map is out of date")
    args = parser.parse_args()
    markdown, warnings = render_markdown(build_map(ROOT, cache_dir=default_cache_dir()), BUDGET_TOKENS, None, git_commit(ROOT))
    for warning in warnings:
        print(f"WARN {warning}", file=sys.stderr)
    current = MAP_PATH.read_text(encoding="utf-8") if MAP_PATH.is_file() else None
    if current == markdown:
        print("codebase map is up to date")
        return 0
    if args.check:
        print("codebase map is out of date: run python .claude/tools/codemap/refresh.py")
        return 1
    MAP_PATH.parent.mkdir(parents=True, exist_ok=True)
    MAP_PATH.write_text(markdown, encoding="utf-8")
    print(f"updated {MAP_PATH.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
'''


def vendor_files(budget_tokens: int) -> list[tuple[str, str]]:
    """(path in the zip, text) for the refresh script and the codemap it runs."""
    base = f"{TOOL_DIR}/{PACKAGE}"
    files = [(SCRIPT_PATH, SCRIPT.replace("__BUDGET__", str(budget_tokens)).replace("__PACKAGE__", PACKAGE)),
             (REQUIREMENTS_PATH, REQUIREMENTS),
             (f"{base}/__init__.py", ""), (f"{base}/scanner/__init__.py", "")]
    for rel in _SHARED:
        files.append((f"{base}/{rel}", (_ROOT / rel).read_text(encoding="utf-8")))
    codemap = _ROOT / "codemap"
    for src in sorted([*codemap.glob("*.py"), *codemap.glob("queries/*.scm")]):
        if src.name != "vendor.py":
            files.append((f"{base}/codemap/{src.relative_to(codemap).as_posix()}", src.read_text(encoding="utf-8")))
    return sorted(files)

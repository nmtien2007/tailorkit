from __future__ import annotations

import argparse
import json
import sys

from . import ScanError, scan_project


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m tailorkit.scanner", description="Read-only project scan.")
    ap.add_argument("path")
    ap.add_argument("--json", action="store_true", help="print JSON")
    ap.add_argument("--max-files", type=int, default=None)
    ns = ap.parse_args(argv)
    from .options import ScanOptions
    opts = ScanOptions(max_files=ns.max_files) if ns.max_files else None
    try:
        res = scan_project(ns.path, opts)
    except ScanError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(res.to_dict(), indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""tailorkit CLI: scan | map | plan | build | serve | bench."""
from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Any

from .benchmark import cli as bench_cli
from .bundle import ExportBlocked, build_toolkit, export_zip, write_zip_atomic
from .library import load_library
from .questions import apply_answers
from .renderers import UnsupportedTarget
from .scanner import ScanError, scan_project
from .spec import SpecError, build_spec

EXIT_OK = 0
EXIT_BAD_INPUT = 2
EXIT_EXPORT_BLOCKED = 3
EXIT_UNSUPPORTED_TARGET = 4
TARGETS = ["claude-code", "copilot", "hermes"]
LOCAL_ADDRESS = "127.0.0.1"


def _print_json(data: Any) -> None:
    print(json.dumps(data, indent=2, ensure_ascii=False))


def _parse_number(text: str) -> float | int:
    return float(text) if "." in text else int(text)


def _parse_answer(value: str, question_type: str | None) -> Any:
    if question_type == "list":
        return [item.strip() for item in value.split(",") if item.strip()]
    if question_type == "number":
        return _parse_number(value)
    return value


def _answers(pairs: list[str]) -> dict[str, Any]:
    """Turn repeated `ID=VALUE` options into typed answers, using each question's declared type."""
    types = {q["id"]: q["type"] for q in load_library().questions()}
    answers: dict[str, Any] = {}
    for pair in pairs:
        key, _, value = pair.partition("=")
        answers[key] = _parse_answer(value, types.get(key))
    return answers


def _spec_from_args(args: argparse.Namespace) -> dict[str, Any]:
    scan = scan_project(args.path)
    autonomy = "ask-on-risk" if args.autonomy == "high" else "ask-before-write"
    options = {"orchestrator": args.orchestrator, "codebaseMap": "builtin" if args.codebase_map else "none"}
    spec = build_spec(scan, str(Path(args.path).resolve()), team={"size": args.team_size, "review": "optional", "autonomy": autonomy},
                      targets=args.target, options=options, confirm_detected=args.confirm_detected)
    if args.answer:
        spec = apply_answers(spec, _answers(args.answer))
    return spec


# ---------- commands: each returns the process exit code ----------
def _cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    from .api import create_app
    uvicorn.run(create_app(), host=LOCAL_ADDRESS, port=args.port, log_level="warning")
    return EXIT_OK


def _cmd_map(args: argparse.Namespace) -> int:
    from .codemap import build_map, render_markdown
    from .codemap.builder import default_cache_dir
    from .codemap.render import git_commit

    codebase_map = build_map(args.path, cache_dir=None if args.no_cache else default_cache_dir())
    if args.json:
        _print_json(codebase_map.to_dict())
        return EXIT_OK
    markdown, warnings = render_markdown(codebase_map, args.budget, date.today().isoformat(), git_commit(args.path))
    for warning in warnings:
        print(f"WARN {warning}", file=sys.stderr)
    print(markdown, end="")
    return EXIT_OK


def _cmd_scan(args: argparse.Namespace) -> int:
    _print_json(scan_project(args.path).to_dict())
    return EXIT_OK


def _cmd_plan(args: argparse.Namespace) -> int:
    toolkit = build_toolkit(_spec_from_args(args))
    _print_json({"plan": toolkit.plan, "notes": toolkit.notes, "estimates": toolkit.result.estimates["total"]})
    return EXIT_OK


def _cmd_build(args: argparse.Namespace) -> int:
    spec = _spec_from_args(args)
    toolkit = build_toolkit(spec)
    for issue in toolkit.issues:
        print(f"{issue.level.upper()} {issue.code} {issue.path}: {issue.message}", file=sys.stderr)
    data = export_zip(toolkit)
    out = Path(args.output or f"tailorkit-{spec['project']['name']}.zip")
    write_zip_atomic(data, out)
    print(f"wrote {out} ({len(data)} bytes, {len(toolkit.zip_files)} files, ~{toolkit.result.estimates['total']} tokens)")
    if toolkit.conflicts:
        print(f"{len(toolkit.conflicts)} file(s) clash with your project: see MERGE-REPORT.md in the zip")
    return EXIT_OK


COMMANDS: dict[str, Callable[[argparse.Namespace], int]] = {
    "serve": _cmd_serve, "map": _cmd_map, "scan": _cmd_scan, "plan": _cmd_plan, "build": _cmd_build,
    "bench": bench_cli.command,
}

# error -> exit code, checked in order
ERROR_EXIT_CODES: tuple[tuple[tuple[type[Exception], ...], int], ...] = (
    ((ScanError, SpecError, ValueError), EXIT_BAD_INPUT),
    ((ExportBlocked,), EXIT_EXPORT_BLOCKED),
    ((UnsupportedTarget,), EXIT_UNSUPPORTED_TARGET),
)


# ---------- argument parsing ----------
def _add_toolkit_options(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--team-size", type=int, default=3)
    parser.add_argument("--autonomy", choices=["ask", "high"], default="ask")
    parser.add_argument("--target", action="append", default=None, choices=TARGETS)
    parser.add_argument("--orchestrator", choices=["auto", "on", "off"], default="auto")
    parser.add_argument("--codebase-map", action="store_true", help="add code_graph/codebase-map.md and its re-scan script")
    parser.add_argument("--confirm-detected", action="store_true", help="treat detected architecture as confirmed")
    parser.add_argument("--answer", action="append", default=[], metavar="ID=VALUE")


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="tailorkit", description="Tailor-made AI toolkit generator (local, offline).")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("scan").add_argument("path")
    for name in ("plan", "build"):
        command = sub.add_parser(name)
        command.add_argument("path")
        _add_toolkit_options(command)
        if name == "build":
            command.add_argument("-o", "--output", default=None)
    map_parser = sub.add_parser("map", help="print the token-budgeted codebase map (tree-sitter + networkx)")
    map_parser.add_argument("path")
    map_parser.add_argument("--budget", type=int, default=1500, help="max tokens (default 1500)")
    map_parser.add_argument("--json", action="store_true", help="print the raw map as JSON instead of markdown")
    map_parser.add_argument("--no-cache", action="store_true")
    sub.add_parser("serve").add_argument("--port", type=int, default=8765)
    bench_cli.add_parser(sub)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    try:
        return COMMANDS[args.cmd](args)
    except Exception as exc:
        for error_types, code in ERROR_EXIT_CODES:
            if isinstance(exc, error_types):
                print(f"error: {exc}", file=sys.stderr)
                return code
        raise


if __name__ == "__main__":
    sys.exit(main())

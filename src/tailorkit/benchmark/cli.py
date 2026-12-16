"""`tailorkit bench ...` subcommands."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

from . import BenchError, report
from . import qaset as qasets
from . import run as runs
from .claude import ClaudeRunner

QUESTION_OPTIONS = (("--prompt", "prompt", None), ("--reference", "reference", None), ("--grading", "grading", qasets.GRADINGS),
                    ("--require", "keywords_required", None), ("--forbid", "keywords_forbidden", None),
                    ("--rubric", "rubric", None), ("--tags", "tags", None), ("--split", "split", qasets.SPLITS))


def add_parser(sub: Any) -> None:
    bench = sub.add_parser("bench", help="compare the installed toolkit with Claude native on your own Q&A set")
    actions = bench.add_subparsers(dest="action", required=True)

    def action(name: str, help_text: str) -> argparse.ArgumentParser:
        parser = actions.add_parser(name, help=help_text)
        parser.add_argument("path", help="project directory")
        parser.add_argument("--set", dest="set_id", default="default")
        return parser

    for name, help_text in (("add", "add a question"), ("edit", "change a question")):
        parser = action(name, help_text)
        if name == "edit":
            parser.add_argument("id")
        for flag, dest, choices in QUESTION_OPTIONS:
            note = "';'-separated" if dest in qasets.LIST_FIELDS else None
            parser.add_argument(flag, dest=dest, choices=choices, help=note)
    action("remove", "delete a question").add_argument("id")
    action("import", "import CSV or JSON").add_argument("file")
    action("export", "export CSV or JSON").add_argument("file")
    action("list", "list questions")
    action("history", "list past runs")
    action("report", "print the Markdown report of a run").add_argument("run_id", nargs="?", type=int)

    parser = action("run", "run the benchmark (calls the Claude API and costs money)")
    defaults = runs.RunConfig()
    parser.add_argument("--dry-run", action="store_true", help=f"{runs.DRY_RUN_QUESTIONS} train questions once, with a cost estimate")
    parser.add_argument("--model", default=defaults.model)
    parser.add_argument("--judge-model", default=defaults.judge_model)
    parser.add_argument("--repeats", type=int, choices=(1, 3, 5), default=defaults.repeats)
    parser.add_argument("--concurrency", type=int, default=defaults.concurrency)
    parser.add_argument("--cost-cap", type=float, default=defaults.cost_cap, help="USD (default %(default)s)")
    parser.add_argument("--threshold", type=float, default=defaults.threshold * 100, help="percent (default %(default)s)")
    parser.add_argument("--timeout", type=int, default=300, help="seconds per question")
    parser.add_argument("--max-turns", type=int, default=25)
    parser.add_argument("--max-output-tokens", type=int)
    parser.add_argument("--exclude", action="append", default=[], metavar="GLOB", help="keep files out of the sandbox")
    parser.add_argument("--allow", action="append", default=[], metavar="FILE", help="let a secret-named file into the sandbox")
    parser.add_argument("--keep-sandbox", action="store_true")
    parser.add_argument("--claude-bin")


def _question_changes(args: argparse.Namespace) -> dict[str, Any]:
    return {dest: value for _, dest, _ in QUESTION_OPTIONS if (value := getattr(args, dest)) is not None}


def _find(data: dict[str, Any], question_id: str) -> int:
    for index, q in enumerate(data["questions"]):
        if q["id"] == question_id:
            return index
    raise BenchError(f"no question {question_id}")


def _edit_set(args: argparse.Namespace) -> int:
    data = qasets.load(args.path, args.set_id, create=args.action in ("add", "import"))
    if args.action == "add":
        data["questions"].append(qasets.normalize(_question_changes(args)))
    elif args.action == "edit":
        index = _find(data, args.id)
        data["questions"][index] = {**data["questions"][index], **_question_changes(args)}
    elif args.action == "remove":
        del data["questions"][_find(data, args.id)]
    else:
        count, errors = qasets.import_file(data, Path(args.file))
        if errors:
            raise BenchError("nothing imported\n  " + "\n  ".join(errors))
        print(f"read {count} question(s)")
        if Path(args.path).resolve() in Path(args.file).resolve().parents:
            print("WARNING: that file is inside the project, so both sides could read the answers. Move it or --exclude it.",
                  file=sys.stderr)
    qasets.save(args.path, data)
    tests = sum(q["split"] == "test" for q in data["questions"])
    print(f"{args.set_id} v{data['version']}: {len(data['questions'])} questions ({tests} test)")
    return 0


def _run(args: argparse.Namespace) -> int:
    if not 0 <= args.threshold <= 100:
        raise BenchError("threshold must be between 0 and 100")
    runner = ClaudeRunner(args.claude_bin, timeout=args.timeout, max_turns=args.max_turns,
                          max_output_tokens=args.max_output_tokens)
    config = runs.RunConfig(
        set_id=args.set_id, model=args.model, judge_model=args.judge_model, repeats=args.repeats, concurrency=args.concurrency,
        cost_cap=args.cost_cap, threshold=args.threshold / 100, dry_run=args.dry_run, exclude=tuple(args.exclude),
        allow=tuple(args.allow), keep_sandbox=args.keep_sandbox)

    def progress(row: dict[str, Any], spent: float) -> None:
        state = f"ERROR {row['error']}" if row["error"] else "ok" if row["correct"] else "wrong"
        print(f"{row['question_id']} {row['side']:9} #{row['repeat']} {state}  (${spent:.3f} spent)", file=sys.stderr)

    record = runs.run_benchmark(args.path, config, runner, progress)
    text = report.render(*runs.load_run(args.path, record["id"]))
    (runs.runs_dir(args.path) / str(record["id"]) / "report.md").write_text(text, "utf-8")
    print(text)
    return 1 if record["status"] == "failed" else 0


def command(args: argparse.Namespace) -> int:
    if args.action in ("add", "edit", "remove", "import"):
        return _edit_set(args)
    if args.action == "run":
        return _run(args)
    if args.action == "export":
        qasets.export_file(qasets.load(args.path, args.set_id), Path(args.file))
    elif args.action == "list":
        for q in qasets.load(args.path, args.set_id)["questions"]:
            print(f"{q['id']}  {q['split']:5}  {q['grading']:7}  {q['prompt']}")
    elif args.action == "report":
        print(report.render(*runs.load_run(args.path, args.run_id)), end="")
    else:
        for run_id in runs.run_ids(args.path):
            record, _ = runs.load_run(args.path, run_id)
            test = (record.get("summary") or {}).get("splits", {}).get("test", {}).get("tailorkit")
            score = f"{test['accuracy'] * 100:.1f}%" if test else "–"
            commit = (record["project"]["commit"] or "–")[:8]
            print(f"#{run_id}  {record['started_at']}  {record['kind']:8}  {record['status']:12}  set v{record['set_version']}  "
                  f"commit {commit}  test {score}  ${record.get('cost_spent', 0):.2f}")
    return 0

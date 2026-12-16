"""Markdown report for one run."""
from __future__ import annotations

from typing import Any

SIDE_NAMES = {"native": "Claude native", "tailorkit": "Tailorkit"}
ROWS = (("Tokens / question", "tokens", "{:,.0f}", 1.0), ("Cost / question (USD)", "cost_usd", "{:.4f}", 1.0),
        ("Time / question (s)", "latency_ms", "{:.1f}", 0.001), ("Time median (s)", "latency_median_ms", "{:.1f}", 0.001),
        ("Time p90 (s)", "latency_p90_ms", "{:.1f}", 0.001), ("Time to first token (s)", "ttft_ms", "{:.1f}", 0.001))


def _pct(value: float) -> str:
    return f"{value * 100:.1f}%"


def _metric_table(split: dict[str, Any]) -> list[str]:
    native, kit = split["native"], split["tailorkit"]
    if not native or not kit:
        return ["_No graded answers from both sides._"]
    lines = ["| Metric | Claude native | Tailorkit | Difference |", "|---|---|---|---|",
             f"| Accuracy | {_pct(native['accuracy'])} ± {_pct(native['accuracy_sd'])} | "
             f"{_pct(kit['accuracy'])} ± {_pct(kit['accuracy_sd'])} | {(kit['accuracy'] - native['accuracy']) * 100:+.1f} points |",
             f"| 95% CI | {_pct(native['ci_low'])} – {_pct(native['ci_high'])} | {_pct(kit['ci_low'])} – {_pct(kit['ci_high'])} | |"]
    for label, key, pattern, scale in ROWS:
        a, b = native[key], kit[key]
        shown = [pattern.format(v * scale) if v is not None else "–" for v in (a, b)]
        change = f"{(b - a) / a * 100:+.0f}%" if a and b is not None else "–"
        lines.append(f"| {label} | {shown[0]} | {shown[1]} | {change} |")
    test = split["mcnemar"]
    meaning = "significant" if test["significant"] else "not significant"
    lines += ["", f"McNemar: {test['only_tailorkit']} pairs only Tailorkit got right, {test['only_native']} only native; "
                  f"p = {test['p_value']:.3f} ({meaning}).",
              f"API/timeout errors excluded: native {native['errors']}, Tailorkit {kit['errors']}."]
    return lines


def _wrong_answers(record: dict[str, Any], rows: list[dict[str, Any]]) -> list[str]:
    wrong = sorted({(r["question_id"], r["repeat"]) for r in rows if not r["correct"] and not r["error"]})
    lines: list[str] = []
    for question_id, repeat in wrong:
        question = record["questions"][question_id]
        lines += [f"### {question_id} ({record['splits'][question_id]}, repeat {repeat})", "",
                  f"**Question:** {question['prompt']}", "", f"**Reference:** {question['reference'] or '(keywords)'}", ""]
        for r in sorted((r for r in rows if (r["question_id"], r["repeat"]) == (question_id, repeat)), key=lambda r: r["side"]):
            state = "error" if r["error"] else "correct" if r["correct"] else "wrong"
            lines += [f"**{SIDE_NAMES[r['side']]}** — {state}. {r['error'] or r['judge_reason']}", "",
                      *(f"> {line}" for line in (r["answer"] or "(no answer)").splitlines()), ""]
    return lines or ["None."]


def render(record: dict[str, Any], rows: list[dict[str, Any]]) -> str:
    config = record["config"]
    summary = record.get("summary")
    commit = record["project"]["commit"]
    lines = [f"# Benchmark run #{record['id']} ({record['kind']}, {record['status']})", "",
             f"- Set: {record['set_id']} v{record['set_version']}",
             f"- Toolkit tested: {record.get('toolkit_source', 'installed')} ({record['config_snapshot_hash']})",
             f"- Project commit: {commit or 'not a git repository'}{' (dirty)' if record['project']['dirty'] else ''}",
             f"- Model: {config['model']} (both sides); judge: {config['judge_model']}; repeats: {config['repeats']}",
             f"- Spent: ${record.get('cost_spent', 0):.2f} of ${config['cost_cap']:.2f}",
             "- Temperature is not configurable in Claude Code; both sides use its default."]
    if not record["os_isolation"]:
        lines.append("- WARNING: bubblewrap unavailable, so only Claude Code permissions isolated the sandbox.")
    if record.get("changed_source_files"):
        lines.append("- **CRITICAL: source files changed during the run:** " + ", ".join(record["changed_source_files"]))
    if record["status"] == "stopped_cost":
        lines.append("- **Stopped at the cost cap**; numbers cover only the finished answers.")
    if not summary:
        return "\n".join(lines) + "\n\nThe run did not finish.\n"
    test = summary["splits"]["test"]["tailorkit"]
    headline = f" — Tailorkit test accuracy {_pct(test['accuracy'])}, threshold {_pct(config['threshold'])}" if test else ""
    lines += ["", f"## Verdict: {summary['verdict'].upper()}{headline}", "", *(f"> {w}" for w in summary["warnings"])]
    if "estimated_full_cost" in record:
        lines += ["", f"Estimated cost of the full run: ${record['estimated_full_cost']:.2f}"]
    for name in ("test", "train", "all"):
        if any(summary["splits"][name][s] for s in SIDE_NAMES):
            lines += ["", f"## {name.capitalize()} questions", "", *_metric_table(summary["splits"][name])]
    lines += ["", "## Wrong answers", "", *_wrong_answers(record, rows)]
    return "\n".join(lines) + "\n"

"""Metric formulas from spec/benchmark.md. Pure functions over result rows."""
from __future__ import annotations

import math
import random
from statistics import mean, median, stdev
from typing import Any

Z = 1.96
BOOTSTRAP_SAMPLES = 2000
SIGNIFICANCE = 0.05
MIN_TEST_QUESTIONS = 20


def wilson(p: float, n: int) -> tuple[float, float]:
    denominator = 1 + Z * Z / n
    centre = p + Z * Z / (2 * n)
    half = Z * math.sqrt(p * (1 - p) / n + Z * Z / (4 * n * n))
    return max(0.0, (centre - half) / denominator), min(1.0, (centre + half) / denominator)


def bootstrap(per_question: list[float]) -> tuple[float, float]:
    rng = random.Random(0)
    n = len(per_question)
    means = sorted(sum(rng.choices(per_question, k=n)) / n for _ in range(BOOTSTRAP_SAMPLES))
    return means[int(0.025 * BOOTSTRAP_SAMPLES)], means[int(0.975 * BOOTSTRAP_SAMPLES) - 1]


def percentile(values: list[float], share: float) -> float:
    ordered = sorted(values)
    return ordered[max(0, math.ceil(share * len(ordered)) - 1)]


def side_summary(rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Summary of one side on one split. Errored rows are counted, never graded."""
    graded = [r for r in rows if not r["error"]]
    errors = len(rows) - len(graded)
    if not graded:
        return None
    by_repeat: dict[int, list[int]] = {}
    by_question: dict[str, list[int]] = {}
    for r in graded:
        by_repeat.setdefault(r["repeat"], []).append(int(r["correct"]))
        by_question.setdefault(r["question_id"], []).append(int(r["correct"]))
    repeats = [mean(by_repeat[k]) for k in sorted(by_repeat)]
    per_question = [mean(v) for v in by_question.values()]
    accuracy = mean(repeats)
    low, high = bootstrap(per_question) if len(repeats) > 1 else wilson(accuracy, len(per_question))
    latency = [r["latency_ms"] for r in graded]
    ttft = [r["ttft_ms"] for r in graded if r["ttft_ms"] is not None]
    return {
        "questions": len(per_question), "answers": len(graded), "errors": errors,
        "accuracy": accuracy, "accuracy_by_repeat": repeats, "accuracy_sd": stdev(repeats) if len(repeats) > 1 else 0.0,
        "ci_low": low, "ci_high": high,
        "tokens": mean(r["tokens_in"] + r["tokens_out"] for r in graded),
        "cost_usd": mean(r["cost_usd"] for r in graded),
        "latency_ms": mean(latency), "latency_median_ms": median(latency), "latency_p90_ms": percentile(latency, 0.9),
        "ttft_ms": mean(ttft) if ttft else None,
    }


def mcnemar(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Exact two-sided McNemar over (question, repeat) pairs answered by both sides."""
    pairs: dict[tuple[str, int], dict[str, bool]] = {}
    for r in rows:
        if not r["error"]:
            pairs.setdefault((r["question_id"], r["repeat"]), {})[r["side"]] = r["correct"]
    both = [p for p in pairs.values() if len(p) == 2]
    only_tailorkit = sum(p["tailorkit"] and not p["native"] for p in both)
    only_native = sum(p["native"] and not p["tailorkit"] for p in both)
    n = only_tailorkit + only_native
    tail = sum(math.comb(n, k) for k in range(min(only_tailorkit, only_native) + 1)) / 2 ** n
    p_value = min(1.0, 2 * tail)
    return {"only_tailorkit": only_tailorkit, "only_native": only_native, "p_value": p_value, "significant": p_value < SIGNIFICANCE}


def summarize(rows: list[dict[str, Any]], splits: dict[str, str], threshold: float, complete: bool) -> dict[str, Any]:
    summary: dict[str, Any] = {"splits": {}}
    for split in ("test", "train", "all"):
        chosen = [r for r in rows if split == "all" or splits[r["question_id"]] == split]
        sides = {s: side_summary([r for r in chosen if r["side"] == s]) for s in ("native", "tailorkit")}
        summary["splits"][split] = {**sides, "mcnemar": mcnemar(chosen)}
    test = summary["splits"]["test"]["tailorkit"]
    warnings = []
    if not test or not complete:
        summary["verdict"] = "inconclusive"
    else:
        summary["verdict"] = "pass" if test["accuracy"] >= threshold else "fail"
        if summary["verdict"] == "pass" and test["ci_low"] < threshold:
            warnings.append("Pass is not certain: the 95% CI lower bound is below the threshold. Add more questions.")
    if test and test["questions"] < MIN_TEST_QUESTIONS:
        warnings.append(f"Only {test['questions']} test questions (fewer than {MIN_TEST_QUESTIONS}): the interval is very wide.")
    summary["warnings"] = warnings
    return summary

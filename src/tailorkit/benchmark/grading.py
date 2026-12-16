"""Exact, keyword and LLM-judge grading (spec FR-3). The judge never learns which side answered."""
from __future__ import annotations

import unicodedata
from typing import Any

JUDGE_PASS = 0.8
JUDGE_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["score", "reason"],
                "properties": {"score": {"type": "number", "minimum": 0, "maximum": 1}, "reason": {"type": "string"}}}


def normalized(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text).casefold().split())


def grade_rule(question: dict[str, Any], answer: str) -> tuple[bool, str]:
    """(correct, reason) for exact and keyword grading."""
    text = normalized(answer)
    if question["grading"] == "exact":
        ok = text == normalized(question["reference"])
        return ok, "" if ok else "answer differs from the reference"
    missing = [k for k in question["keywords_required"] if normalized(k) not in text]
    banned = [k for k in question["keywords_forbidden"] if normalized(k) in text]
    parts = ([f"missing: {', '.join(missing)}"] if missing else []) + ([f"forbidden: {', '.join(banned)}"] if banned else [])
    return not parts, "; ".join(parts)


def judge_prompt(question: dict[str, Any], rubric: str, answer: str) -> str:
    return (f"Rubric:\n{question.get('rubric') or rubric}\n\n<question>\n{question['prompt']}\n</question>\n\n"
            f"<reference>\n{question['reference']}\n</reference>\n\n<answer>\n{answer}\n</answer>\n\n"
            "Score the answer from 0 to 1 and give a one or two sentence reason.")

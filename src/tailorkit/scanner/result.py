from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


class ScanError(Exception):
    """Raised for an unusable project root (missing, not a directory, unreadable)."""


@dataclass
class ScanResult:
    facts: dict[str, Any]
    architecture: dict[str, Any]
    warnings: list[str] = field(default_factory=list)
    skipped: dict[str, int] = field(default_factory=dict)
    ai_config: list[dict[str, Any]] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)   # things the scanner cannot know -> ask the user

    def to_dict(self) -> dict[str, Any]:
        return {
            "facts": self.facts,
            "architecture": self.architecture,
            "warnings": self.warnings,
            "skipped": self.skipped,
            "aiConfig": self.ai_config,
            "notes": self.notes,
        }

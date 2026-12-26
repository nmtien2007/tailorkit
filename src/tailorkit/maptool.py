"""Where the shipped codemap refresh script lives and how agents are told to run it (no heavy imports)."""
from __future__ import annotations

from typing import Any

TOOL_DIR = ".claude/tools/codemap"
SCRIPT_PATH = f"{TOOL_DIR}/refresh.py"
REQUIREMENTS_PATH = f"{TOOL_DIR}/requirements.txt"
REFRESH_COMMAND = f"python {SCRIPT_PATH}"
INSTALL_COMMAND = f"pip install -r {REQUIREMENTS_PATH}"


def has_map(spec: dict[str, Any]) -> bool:
    return spec["options"].get("codebaseMap") == "builtin"


def map_flags(spec: dict[str, Any]) -> dict[str, Any]:
    """Template flags for the context files (CLAUDE.md, AGENTS.md)."""
    return {"map": has_map(spec) and bool(spec["project"]["path"]), "refresh_cmd": REFRESH_COMMAND, "install_cmd": INSTALL_COMMAND}

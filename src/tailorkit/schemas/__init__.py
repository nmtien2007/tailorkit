"""JSON Schemas shared by every module (SPEC section 5)."""
from __future__ import annotations

import json
from functools import lru_cache
from importlib import resources
from typing import Any

SPEC_SCHEMA = "toolkit-spec.schema.json"
MANIFEST_SCHEMA = "manifest.schema.json"


@lru_cache(maxsize=None)
def load_schema(name: str) -> dict[str, Any]:
    return json.loads(resources.files(__package__).joinpath(name).read_text(encoding="utf-8"))


def subschema(name: str, definition: str) -> dict[str, Any]:
    """A schema validating one $defs entry, keeping $ref resolution intact."""
    root = load_schema(name)
    return {"$schema": root["$schema"], "$defs": root["$defs"], "$ref": f"#/$defs/{definition}"}


def validation_errors(schema: dict[str, Any], doc: Any) -> list[str]:
    """Validate with jsonschema (a dev dependency). Returns [] if jsonschema is not installed."""
    try:
        from jsonschema import Draft202012Validator, FormatChecker
    except ImportError:  # pragma: no cover - runtime install without dev extras
        return []
    v = Draft202012Validator(schema, format_checker=FormatChecker())
    return [f"{'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message}" for e in v.iter_errors(doc)]

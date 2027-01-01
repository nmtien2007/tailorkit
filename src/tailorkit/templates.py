"""/api/templates: the built-in flow templates and the ones the user saved. Applying one is done by the UI, as edits
of the draft, so that it reaches the export the same way as anything else the user adds."""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Body
from jsonschema import Draft202012Validator

from . import extensions, store
from .library import flow_templates
from .schemas import SPEC_SCHEMA, load_schema
from .security import find_secrets

MAX_ITEMS = 60
MAX_BYTES = 500_000

router = APIRouter(prefix="/api/templates")


def _items(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_ITEMS:
        raise ValueError(f"a template holds 1 to {MAX_ITEMS} items")
    schema = load_schema(SPEC_SCHEMA)
    validator = Draft202012Validator({"$ref": "#/$defs/PlanItem", "$defs": schema["$defs"]})
    clean = []
    for entry in raw:
        if not isinstance(entry, dict) or entry.get("kind") not in ("agents", "skills", "commands"):
            raise ValueError("unknown kind of item")
        item = entry.get("item")
        if not isinstance(item, dict):
            raise ValueError("an item is missing")
        item = {k: v for k, v in item.items() if k not in ("template", "reason", "edited")} | {"origin": "custom", "status": "active"}
        if error := next(validator.iter_errors(item), None):
            raise ValueError(f"item '{item.get('name')}': {error.message}")
        clean.append({"kind": entry["kind"], "item": item})
    return clean


def _extension(kind: str, raw: Any) -> dict[str, Any]:
    """A hook or MCP server as kept for later: checked like one in a spec, and without literal env or header values."""
    if not isinstance(raw, list) or len(raw) != 1 or not isinstance(raw[0], dict):
        raise ValueError(f"a {kind} template holds one entry")
    item = {k: v for k, v in raw[0].items() if k not in ("status", "source", "agents")}   # these belong to one project
    schema = load_schema(SPEC_SCHEMA)
    ref = {"$ref": f"#/$defs/{'Hook' if kind == 'hook' else 'McpServer'}", "$defs": schema["$defs"]}
    if error := next(Draft202012Validator(ref).iter_errors(item), None):
        raise ValueError(f"{kind} '{item.get('name')}': {error.message}")
    key = "handler" if kind == "hook" else "config"
    return {**item, key: extensions.mask(item[key], item["name"])[0]}


def _saved(row: store.SavedTemplate) -> dict[str, Any]:
    data = json.loads(row.items)
    entry = {"id": row.id, "type": row.kind, "name": row.name, "createdAt": row.created_at}
    return entry | ({"items": [], "extension": data} if row.kind in ("hook", "mcp") else {"items": data})


@router.get("")
def list_all():
    builtin = [{**f, "type": "flow", "items": [{"kind": e["kind"], "item": {**e["item"], "origin": "custom", "status": "active"}}
                                               for e in f["items"]]} for f in flow_templates()]
    return {"builtin": builtin, "saved": [_saved(r) for r in store.list_templates()]}


@router.post("")
def save(body: dict[str, Any] = Body(...)):
    kind, name = body.get("type"), str(body.get("name") or "").strip()[:100]
    if kind not in ("flow", "item", "hook", "mcp") or not name:
        raise ValueError("'type' and 'name' are required")
    items = _extension(kind, body.get("items")) if kind in ("hook", "mcp") else _items(body.get("items"))
    if kind == "item" and len(items) != 1:
        raise ValueError("an item template holds one item")
    text = json.dumps(items, ensure_ascii=False)
    if len(text) > MAX_BYTES:
        raise ValueError("the template is too large")
    if find_secrets(text):
        raise ValueError("the template seems to contain a secret: remove it first")
    return _saved(store.add_template(kind, name, text))


@router.delete("/{template_id}")
def remove(template_id: str):
    store.delete_template(template_id)
    return {"deleted": template_id}

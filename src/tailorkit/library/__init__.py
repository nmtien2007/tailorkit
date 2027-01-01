"""Template library: Markdown + YAML frontmatter, locked regions, slots (SPEC section 4)."""
from __future__ import annotations

import ast
import re
from dataclasses import dataclass
from functools import lru_cache
from importlib import resources
from typing import Any

import yaml
from jinja2 import Environment, StrictUndefined

from .. import TEMPLATE_LIBRARY_VERSION

LOCKED_RE = re.compile(r"<!-- locked:start -->.*?<!-- locked:end -->", re.S)
SLOT_RE = re.compile(r"\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}")
_FM_RE = re.compile(r"\A---\n(.*?)\n---\n?(.*)\Z", re.S)
MISSING_SLOT = "_Not specified: ask the user (core/escalation)._"

# Own delimiters so Jinja never touches the {{slot}} syntax of templates.
_JINJA = Environment(
    block_start_string="[%", block_end_string="%]", variable_start_string="[[", variable_end_string="]]",
    comment_start_string="[#", comment_end_string="#]", trim_blocks=True, lstrip_blocks=True,
    keep_trailing_newline=True, undefined=StrictUndefined, autoescape=False,
)


@dataclass(frozen=True)
class Template:
    id: str
    kind: str
    version: str
    meta: dict[str, Any]
    body: str
    path: str = ""

    @property
    def ref(self) -> str:
        return f"{self.id}@{self.version}"

    def get(self, key: str, default: Any = None) -> Any:
        return self.meta.get(key, default)

    @property
    def locked_blocks(self) -> list[str]:
        return LOCKED_RE.findall(self.body)


def parse_template(text: str, path: str = "") -> Template:
    m = _FM_RE.match(text)
    if not m:
        raise ValueError(f"template without frontmatter: {path}")
    meta = yaml.safe_load(m.group(1)) or {}
    for key in ("id", "kind", "version"):
        if key not in meta:
            raise ValueError(f"template {path}: missing '{key}'")
    return Template(meta["id"], meta["kind"], str(meta["version"]), meta, m.group(2), path)


def render_body(body: str, slots: dict[str, str], flags: dict[str, Any] | None = None) -> str:
    """Jinja pass (own delimiters) then slot fill. Unknown slots get an explicit 'ask the user' text."""
    text = _JINJA.from_string(body).render(**(flags or {}))
    return SLOT_RE.sub(lambda m: MISSING_SLOT if slots.get(m.group(1)) is None else str(slots[m.group(1)]), text)


class Library:
    def __init__(self, templates: dict[str, Template]):
        self._t = templates
        self.version = TEMPLATE_LIBRARY_VERSION

    def get(self, tid: str) -> Template:
        return self._t[tid]

    def has(self, tid: str) -> bool:
        return tid in self._t

    def all(self) -> list[Template]:
        return sorted(self._t.values(), key=lambda t: t.id)

    def questions(self) -> list[dict[str, Any]]:
        text = resources.files(__package__).joinpath("questions.yaml").read_text(encoding="utf-8")
        return yaml.safe_load(text)


def flow_templates() -> list[dict[str, Any]]:
    """Ready-made flows: items the user can put into a project in one step."""
    return yaml.safe_load(resources.files(__package__).joinpath("flows.yaml").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def load_library() -> Library:
    out: dict[str, Template] = {}

    def walk(node, prefix: str = "") -> None:
        for child in sorted(node.iterdir(), key=lambda c: c.name):
            if child.is_dir():
                walk(child, f"{prefix}{child.name}/")
            elif child.name.endswith(".md"):
                t = parse_template(child.read_text(encoding="utf-8"), f"{prefix}{child.name}")
                if t.id in out:
                    raise ValueError(f"duplicate template id {t.id}")
                out[t.id] = t

    walk(resources.files(__package__))
    return Library(out)


# ---------- safe `when` expressions ----------
class _Ctx(dict):
    """dict with attribute access; missing keys read as None."""

    def __getattr__(self, k: str) -> Any:
        return self.get(k)


def _wrap(v: Any) -> Any:
    if isinstance(v, dict):
        return _Ctx({k: _wrap(x) for k, x in v.items()})
    if isinstance(v, list):
        return [_wrap(x) for x in v]
    return v


_ALLOWED = (ast.Expression, ast.BoolOp, ast.And, ast.Or, ast.UnaryOp, ast.Not, ast.Compare, ast.Eq, ast.NotEq,
            ast.In, ast.NotIn, ast.Is, ast.IsNot, ast.Name, ast.Load, ast.Attribute, ast.Subscript, ast.Constant,
            ast.Tuple, ast.List, ast.Gt, ast.GtE, ast.Lt, ast.LtE)


def eval_when(expr: str | bool | None, ctx: dict[str, Any]) -> bool:
    if expr in (None, True, "always"):
        return True
    if expr is False:
        return False
    tree = ast.parse(str(expr), mode="eval")
    for node in ast.walk(tree):
        if not isinstance(node, _ALLOWED):
            raise ValueError(f"disallowed syntax in when-expression: {expr!r}")
    env = {k: _wrap(v) for k, v in ctx.items()}
    try:
        return bool(eval(compile(tree, "<when>", "eval"), {"__builtins__": {}}, _Ctx(env)))  # noqa: S307 (whitelisted AST)
    except (IndexError, TypeError, KeyError):
        return False

"""Functions, the calls they make and their cyclomatic complexity, for the call graph view.

Calls are matched by name between a file and the files it imports, so the result is a best guess:
tree-sitter sees syntax only, not types."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import PurePosixPath
from typing import Any

from .extract import _load, grammar_key, parse, sanitize_params

_FUNCTIONS = {"function_definition", "function_declaration", "generator_function_declaration", "method_definition",
              "method_declaration", "constructor_declaration", "local_function_statement", "arrow_function", "function_expression"}
_CALLS = {"call", "call_expression", "method_invocation", "invocation_expression"}
_DECISIONS = {"if_statement", "elif_clause", "for_statement", "for_in_statement", "enhanced_for_statement", "foreach_statement",
              "while_statement", "do_statement", "except_clause", "catch_clause", "case_clause", "switch_case",
              "expression_case", "type_case", "conditional_expression", "ternary_expression", "boolean_operator", "if_clause"}
_SELF = {"self", "this", "cls"}

@dataclass
class Function:
    file: str
    name: str
    signature: str
    line: int
    end: int
    complexity: int = 1
    syntax: str = ""
    calls: set[tuple[str, str]] = field(default_factory=set)  # (receiver, name); receiver "" for a plain call


def _text(node: Any) -> str:
    return node.text.decode("utf-8", "replace") if node is not None else ""


def _name_of(node: Any) -> str:
    """A function's name; anonymous functions take the variable or property they are assigned to."""
    name = node.child_by_field_name("name")
    if name is None and node.parent is not None and node.parent.type in {"variable_declarator", "pair", "public_field_definition"}:
        name = node.parent.child_by_field_name("name") or node.parent.child_by_field_name("key")
    return _text(name)


def _callee(node: Any) -> tuple[str, str] | None:
    if node.type == "method_invocation":
        return _text(node.child_by_field_name("object")), _text(node.child_by_field_name("name"))
    target = node.child_by_field_name("function")
    if target is None:
        return None
    if target.type == "identifier":
        return "", _text(target)
    for member, owner in (("attribute", "object"), ("property", "object"), ("field", "operand"), ("name", "expression")):
        name = target.child_by_field_name(member)
        if name is not None:
            return _text(target.child_by_field_name(owner)), _text(name)
    return None


def _is_decision(node: Any) -> bool:
    if node.type in _DECISIONS:
        return True
    if node.type == "binary_expression":
        op = node.child_by_field_name("operator")
        return op is not None and op.type in {"&&", "||", "??"}
    return node.type in {"switch_label", "switch_section"} and not _text(node).startswith("default")


def functions_of(path: str, source: bytes) -> list[Function]:
    key = grammar_key(path)
    loaded = _load(key) if key else None
    if loaded is None:
        return []
    out: list[Function] = []
    deepest: dict[int, int] = {}
    stack: list[tuple[Any, int, tuple[str, ...]]] = [(parse(loaded[0], source).root_node, -1, ())]
    while stack:  # iterative: generated files can nest deeper than Python's recursion limit
        node, owner, trail = stack.pop()
        if node.type in _FUNCTIONS and (name := _name_of(node)):
            params = node.child_by_field_name("parameters")
            out.append(Function(path, name, name + (sanitize_params(_text(params)) if params is not None else "()"),
                                node.start_point[0] + 1, node.end_point[0] + 1, syntax=node.type))
            owner, trail = len(out) - 1, (node.type,)
        elif owner >= 0:
            if node.is_named:
                trail = (*trail, node.type)
            if _is_decision(node):
                out[owner].complexity += 1
                if len(trail) > deepest.get(owner, 0):
                    deepest[owner] = len(trail)
                    out[owner].syntax = " > ".join(
                        t for t in trail if t == trail[0] or "block" in t or t.endswith(("_statement", "_clause")))
            if node.type in _CALLS and (callee := _callee(node)):
                out[owner].calls.add(callee)
        stack.extend((c, owner, trail) for c in reversed(node.children))
    return sorted(out, key=lambda f: f.line)


def _stem(path: str) -> str:
    return PurePosixPath(path).stem.lower().rstrip("s")


def _handler(functions: list[Function], path: str, line: int) -> int:
    """The function a publish or consume call belongs to: the innermost one around it, else the one a decorator sits on."""
    inside = [i for i, f in enumerate(functions) if f.file == path and f.line <= line <= f.end]
    if inside:
        return min(inside, key=lambda i: functions[i].end - functions[i].line)
    below = [i for i, f in enumerate(functions) if f.file == path and line < f.line <= line + 5]
    if below:
        return min(below, key=lambda i: functions[i].line)
    name = PurePosixPath(path).name  # a client set up at the top of the file
    found = next((i for i, f in enumerate(functions) if f.file == path and f.name == name), None)
    if found is None:
        functions.append(Function(path, name, f"{name} (top level)", line, line, syntax="module"))
        found = len(functions) - 1
    return found


def call_graph(focus: str, sources: dict[str, bytes], imports: dict[str, list[str]],
               messages: list[tuple[str, str, str, str, int]] = ()) -> dict[str, Any]:
    """The focus file's functions, their direct callers, what they call (two steps out), and the topics and queues
    that connect them to publishers and consumers elsewhere."""
    functions = [f for path in sorted(sources) for f in functions_of(path, sources[path])]
    index: dict[tuple[str, str], int] = {}
    for i, f in enumerate(functions):
        index.setdefault((f.file, f.name), i)
    edges: set[tuple[int, int]] = set()
    for i, f in enumerate(functions):
        for receiver, name in f.calls:
            if not receiver or receiver in _SELF:
                local = index.get((f.file, name))
                found = [local] if local is not None else []
                if not found and not receiver:  # a plain call to something imported
                    found = [index[(g, name)] for g in imports.get(f.file, []) if (g, name) in index]
            else:  # `module.func()`: the receiver has to look like the module, or `x.to_dict()` would match anything
                found = [index[(g, name)] for g in imports.get(f.file, [])
                         if (g, name) in index and receiver.split(".")[-1].lower().startswith(_stem(g))]
            if len(found) != 1:  # ambiguous or unknown: better no arrow than a wrong one
                continue
            target = found[0]
            if target != i:
                edges.add((i, target))
    publishes: set[tuple[int, str]] = set()
    consumes: set[tuple[str, int]] = set()
    brokers: dict[str, set[str]] = {}
    for topic, broker, role, path, line in messages:
        if path not in sources:
            continue
        i = _handler(functions, path, line)
        brokers.setdefault(topic, set()).add(broker)
        if role == "publish":
            publishes.add((i, topic))
        else:
            consumes.add((topic, i))
    own = {i for i, f in enumerate(functions) if f.file == focus}
    kept = own | {a for a, b in edges if b in own}
    frontier = set(own)
    for _ in range(2):
        frontier = {b for a, b in edges if a in frontier} - kept
        kept |= frontier
    # topics touched by what is shown bring in both of their ends
    topics = {t for i, t in publishes if i in kept} | {t for t, i in consumes if i in kept}
    handlers = {i for t, i in consumes if t in topics}
    kept |= {i for i, t in publishes if t in topics} | handlers
    kept |= {b for a, b in edges if a in handlers}  # follow the message into what the handler does
    ids = {i: f"{f.file}:{f.line}:{f.name}" for i, f in enumerate(functions)}
    nodes = [{"id": ids[i], "kind": "function", "file": f.file, "name": f.name, "signature": f.signature, "line": f.line,
              "end": f.end, "complexity": f.complexity, "syntax": f.syntax} for i, f in enumerate(functions) if i in kept]
    nodes += [{"id": f"topic:{t}", "kind": "topic", "file": "", "name": t, "signature": t, "line": 0, "end": 0,
               "complexity": 0, "syntax": ", ".join(sorted(brokers[t]))} for t in sorted(topics)]
    links = [[ids[a], ids[b]] for a, b in sorted(edges) if a in kept and b in kept]
    links += [[ids[i], f"topic:{t}"] for i, t in sorted(publishes) if t in topics]
    links += [[f"topic:{t}", ids[i]] for t, i in sorted(consumes) if t in topics]
    return {"nodes": nodes, "edges": links}

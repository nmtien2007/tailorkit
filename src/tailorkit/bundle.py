"""Build the toolkit and export it as ONE zip (SPEC section 8). Never writes into the project."""
from __future__ import annotations

import copy
import difflib
import hashlib
import io
import json
import os
import tempfile
import zipfile
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any

from . import SCHEMA_VERSION, TEMPLATE_LIBRARY_VERSION, __version__, context_merge, extensions, flow
from .imported import ImportedFile, read_imported, render_imported
from .layout import for_targets
from .library import LOCKED_RE, load_library, render_body
from .maptool import HOOK_COMMAND, INSTALL_COMMAND, REFRESH_COMMAND, REFRESH_EVENTS, SCRIPT_PATH, map_flags
from .planner import plan_toolkit
from .renderers import RenderedFile, RenderResult, render
from .renderers.common import tokens
from .scanner.result import ScanError
from .scanner.safefs import SafeRoot
from .schemas import MANIFEST_SCHEMA, SPEC_SCHEMA, load_schema, subschema, validation_errors
from .security import find_secrets
from .uploads import extra_files, upload_sources
from .validator import Issue, has_errors, validate

MAX_ZIP_BYTES = 5 * 1024 * 1024
# only the context file (CLAUDE.md) sits at the project root; everything of ours goes under .claude/
MANIFEST_PATH = ".claude/tailorkit/manifest.json"
README_PATH = ".claude/README-INSTALL.md"
MERGE_REPORT = ".claude/MERGE-REPORT.md"
MERGE_DIR = ".claude/_merge/"
MAX_DIFF_LINES = 80
CONTEXT_FILES = {"claude-code": "CLAUDE.md", "hermes": "AGENTS.md"}
MAP_SNIPPET_PATH = ".claude/tailorkit/codebase-map-instructions.md"
CODEMAP_PATH = "code_graph/codebase-map.md"
CODEMAP_BUDGET_TOKENS = 1500
EDITABLE_FILES = ("CLAUDE.md", "AGENTS.md", "docs/ai/architecture.md")
HERMES_SHADOWING_FILES = (".hermes.md", "HERMES.md", "AGENTS.override.md")


class ExportBlocked(Exception):
    def __init__(self, issues: list[Issue]):
        self.issues = issues
        super().__init__("export blocked by validation errors: " + "; ".join(f"{i.code} {i.path}" for i in issues if i.level == "error"))


@dataclass
class Rendered:
    """Everything made from the spec. What depends on the state of the project folder is left to `package`."""
    spec: dict[str, Any]                 # with its plan
    notes: list[str]
    result: RenderResult                 # files at their place in the zip
    tool_files: dict[str, str]
    bodies: dict[str, str]
    own_setup: bool


@dataclass
class Toolkit:
    spec: dict[str, Any]
    plan: dict[str, Any]
    notes: list[str]
    result: RenderResult
    issues: list[Issue]
    conflicts: list[str] = field(default_factory=list)
    zip_files: dict[str, str] = field(default_factory=dict)   # path in zip -> text
    manifest: dict[str, Any] = field(default_factory=dict)
    tool_files: dict[str, str] = field(default_factory=dict)  # refresh script + codemap copy: in the zip, not in the preview
    diffs: dict[str, str | None] = field(default_factory=dict)  # clashing path -> diff (None: existing file unreadable)
    bodies: dict[str, str] = field(default_factory=dict)  # "<kind>s:<name>" -> instructions in the user's own file
    own_setup: bool = False  # the project already has agents, skills or commands

    @property
    def blocked(self) -> bool:
        return has_errors(self.issues)


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _existing_text(root: SafeRoot | None, path: str) -> tuple[bool, str | None]:
    if root is None:
        return False, None
    if not root.exists(path):
        return False, None
    return True, root.read_text(path, 200_000)


def _open_project(path: str) -> SafeRoot | None:
    try:
        return SafeRoot(path)
    except ScanError:
        return None


def _merge_diff(old: str, new: str) -> list[str]:
    return list(difflib.unified_diff(old.splitlines(), new.splitlines(), "yours", "tailorkit", lineterm="", n=2))


def _merge_report_section(path: str, diff: list[str] | None) -> list[str]:
    if diff is None:
        return [f"## {path}", "_Existing file could not be read (binary, too large or sensitive): no diff._\n"]
    truncated = "\n... (truncated)" if len(diff) > MAX_DIFF_LINES else ""
    return [f"## {path}", "```diff\n" + "\n".join(diff[:MAX_DIFF_LINES]) + truncated + "\n```\n"]


def _merge_path(path: str) -> str:
    """Where a clashing file goes: `.claude/agents/x.md` -> `.claude/_merge/agents/x.md`."""
    return MERGE_DIR + path.removeprefix(".claude/")  # moved to `_merge/` without Claude Code


def _relocate_result(result: RenderResult, move: Callable[[str], str]) -> None:
    for f in result.files:
        f.path, f.content = move(f.path), move(f.content)
        f.locked = [move(block) for block in f.locked]
    result.files.sort(key=lambda f: f.path)
    if "files" in result.estimates:
        result.estimates["files"] = {move(p): n for p, n in result.estimates["files"].items()}


def _must_not_copy(text: str, project_path: str) -> bool:
    """A secret or this machine's path: such text of the user's stays out of the zip, diffs included."""
    return bool(find_secrets(text)) or bool(project_path) and project_path in text


def _place_files(
    files: list[RenderedFile], root: SafeRoot | None, known_existing: set[str],
    move: Callable[[str], str], unreadable: bool = False,
    project_path: str = "") -> tuple[dict[str, str], list[str], dict[str, str | None]]:
    """Files that clash with the project go under `.claude/_merge/` with a diff; the rest go in as they are.

    Returns (zip files, clashing paths, path -> diff text or None when the existing file is unreadable)."""
    zip_files: dict[str, str] = {}
    conflicts: list[str] = []
    diffs: dict[str, str | None] = {}
    report = ["# Merge report", "",
              "These files already exist in your project, so the new version is under `.claude/_merge/`. "
              "Compare, merge by hand, then delete `.claude/_merge/`.",
              ""]
    for f in files:
        private = f.kind in extensions.PRIVATE_KINDS
        if private:   # may hold keys: only asked whether it is there; without a readable project, assume it is
            exists, old = (root.exists(f.path) if root else unreadable), None
        else:
            exists, old = _existing_text(root, f.path)
            if old is not None and _must_not_copy(old, project_path):
                old = None
        if not (exists or f.path in known_existing):
            zip_files[f.path] = f.content
            continue
        conflicts.append(f.path)
        zip_files[move(_merge_path(f.path))] = f.content
        diff = None if old is None else _merge_diff(old, f.content)
        diffs[f.path] = None if diff is None else "\n".join(diff)
        if private:
            report += [f"## {f.path}", "_Not opened, as it may hold keys. Copy the entries of the new file into yours by hand._\n"]
        else:
            report += _merge_report_section(f.path, diff)
    if conflicts:
        zip_files[move(MERGE_REPORT)] = move("\n".join(report[:3])) + "\n" + "\n".join(report[3:])
    return zip_files, conflicts, diffs


def _add_imported(plan: dict[str, Any], result: RenderResult, sources: list[ImportedFile], own_setup: bool) -> dict[str, str]:
    """Add the user's own files to the result and leave out what they did not ask for. Returns their instructions."""
    if not sources:
        return {}
    by_item = {f"{key}:{i['name']}": i for key in ("agents", "skills", "commands") for i in plan[key]
               if i["origin"] == "imported" and i["status"] == "active"}
    plan_skills = {i["name"] for i in plan["skills"] if i["status"] == "active"}
    added = {s.path: render_imported(by_item[key], s, plan_skills)
             for s in sources if (key := f"{s.kind}s:{s.name}") in by_item}
    # no context files or rules of ours; our docs only when an item of ours, which reads them, is switched on
    ours = any(i["origin"] == "template" and i["status"] == "active" for key in ("agents", "skills", "commands") for i in plan[key])
    kept = [f for f in result.files if f.path not in added and (not own_setup or f.item or (ours and f.target == "shared"))]
    result.files = sorted(kept + list(added.values()), key=lambda f: f.path)
    result.estimates["files"] = {f.path: tokens(f.content) for f in result.files}
    result.estimates["total"] = sum(result.estimates["files"].values())
    result.estimates["agent_descriptions"] = sum(tokens(f.content.split("---\n")[1]) for f in result.files
                                                 if f.kind == "agent" and f.content.startswith("---\n"))
    return {f"{s.kind}s:{s.name}": s.body for s in sources}


def _close_removed_links(drawn: dict[str, Any], result: RenderResult) -> None:
    """What the user removed must be gone from the files too, also where the text itself names an agent."""
    agents = [i["name"] for i in drawn["agents"]]
    emptied = {f"{key[:-1]}:{i['name']}": i["name"] for key in ("agents", "commands") for i in drawn[key]
               if "uses" in i and not flow.names(i["uses"], "agent")}
    for f in result.files:
        if f.item not in emptied:
            continue
        content = flow.close_off(f.content, [a for a in agents if a != emptied[f.item]], f.locked)
        if content != f.content:
            f.content, f.changed = content, True
            result.estimates["files"][f.path] = tokens(content)
    result.estimates["total"] = sum(result.estimates["files"].values())


def _add_map_instructions(spec: dict[str, Any], result: RenderResult, root: SafeRoot | None,
                          move: Callable[[str], str]) -> str:
    """With the user's own setup no context file of ours is written, so nothing would point agents at the codebase map.

    Offers their own file with the instructions appended (it lands under `_merge/`). Returns the README note."""
    if CODEMAP_PATH not in {f.path for f in result.files}:
        return ""
    template = load_library().get("doc/map-instructions")
    snippet = move(render_body(template.body, {}, map_flags(spec)).strip() + "\n")
    steps: list[str] = []
    for target in sorted(spec["targets"]):
        name = CONTEXT_FILES[target]
        exists, old = _existing_text(root, name)
        if old is not None and CODEMAP_PATH in old:
            continue   # their file already points at the map
        path = name
        content = snippet if old is None else old.rstrip("\n") + "\n\n" + snippet
        # a file that cannot be read, or holds something we must not ship, is not copied: offer the section alone
        if exists and (old is None or find_secrets(old) or spec["project"]["path"] in old):
            path, content = move(MAP_SNIPPET_PATH), snippet
            steps.append(f"Paste the section in `{path}` into your `{name}`.")
        elif exists:
            steps.append(f"Copy `{move(_merge_path(name))}` over your `{name}`: it is your file with a codebase map section added.")
        else:
            steps.append(f"`{name}` is new: it tells agents to read the codebase map.")
        result.files.append(RenderedFile(path, content, "context" if path == name else "doc", target,
                                         templates=[template.ref], user_owned=True))
        result.estimates["files"][path] = tokens(content)
    result.files.sort(key=lambda f: f.path)
    result.estimates["total"] = sum(result.estimates["files"].values())
    result.warnings.extend(f"Codebase map: {step}" for step in steps)
    return "\n## Codebase map\n\n" + "".join(f"- {step}\n" for step in steps) if steps else ""


def _installed_as_generated(root: SafeRoot, path: str, text: str, move: Callable[[str], str]) -> bool:
    """True when the file in the project is one we wrote and nobody changed since."""
    try:
        entries = json.loads(root.read_text(move(MANIFEST_PATH), 1_000_000) or "{}").get("files", [])
        return any(e["path"] == path and e["sha256"] == _sha(text) for e in entries)
    except (ValueError, KeyError, TypeError, AttributeError):
        return False


def _keep_own_context(spec: dict[str, Any], result: RenderResult, root: SafeRoot | None,
                      move: Callable[[str], str]) -> tuple[list[Issue], str]:
    """A project with its own CLAUDE.md or AGENTS.md gets that file back with the missing parts appended.

    Done at export time, from the file as it is now. Returns the issues and the README note."""
    issues: list[Issue] = []
    notes: list[str] = []
    for f in result.files:
        if f.path not in CONTEXT_FILES.values():
            continue
        exists, old = _existing_text(root, f.path)
        if not exists:
            continue
        if old is None or _must_not_copy(old, spec["project"]["path"]):
            issues.append(Issue("warning", "context-not-combined", f.path,
                                "your file could not be copied (unreadable, a secret or this machine's path in it): "
                                "the new one does not contain your text, so do not copy it over yours"))
            continue
        if _installed_as_generated(root, f.path, old, move):
            continue
        f.content = context_merge.combine(old, f.content, move(REFRESH_COMMAND))
        f.changed, f.user_owned = f.content != old, True
        result.estimates["files"][f.path] = tokens(f.content)
        if f.changed:
            notes.append(f"`{move(_merge_path(f.path))}` is your `{f.path}` with a section added at the end: copy it over yours.")
    result.estimates["total"] = sum(result.estimates["files"].values())
    return issues, "\n## Your context files\n\n" + "".join(f"- {n}\n" for n in notes) if notes else ""


def _add_upload_files(spec: dict[str, Any], plan: dict[str, Any], result: RenderResult) -> None:
    extras = extra_files(spec, plan)
    if not extras:
        return
    paths = {f.path for f in extras}
    result.files = sorted([f for f in result.files if f.path not in paths] + extras, key=lambda f: f.path)
    result.estimates["files"].update({f.path: tokens(f.content) for f in extras})
    result.estimates["total"] = sum(result.estimates["files"].values())


def _left_in_project(spec: dict[str, Any], result: RenderResult) -> str:
    """After an upload: the project's own items that are not part of the toolkit. A zip cannot delete them."""
    if not spec.get("uploads"):
        return ""
    kept = {f.path for f in result.files}
    left = sorted(i["path"] for i in spec.get("existingToolkit", [])
                  if i["kind"] in ("agent", "skill", "command") and i["path"] not in kept)
    if not left:
        return ""
    return ("\n## Still in your project\n\nThese are not part of this toolkit. Extracting it does not remove them: "
            "delete them yourself if you no longer want them.\n\n" + "".join(f"- `{p}`\n" for p in left))


def _render_readme(spec: dict[str, Any], result: RenderResult, conflicts: list[str]) -> tuple[str, list[str]]:
    """README-INSTALL.md text and the template refs it was built from."""
    lib = load_library()
    review = [*[f.path for f in result.files if f.kind == "context"], *[f.path for f in result.files if f.kind == "rule"],
              "docs/ai/wiki/decisions.md"]
    written = {f.path for f in result.files}
    review = [moved for p in review if (moved := for_targets(spec["targets"])(p)) in written]
    clash_note = " (clashes with an existing file: see `.claude/_merge/`)"
    readme = render_body(lib.get("doc/readme-install").body, {
        "file_count": str(sum(f.changed for f in result.files) + 2), "target_list": ", ".join(spec["targets"]),
        "review_list": "\n".join(f"   - `{p}`" + (clash_note if p in conflicts else "") for p in review),
    })
    templates = ["doc/readme-install@1.0.0"]
    if "hermes" in spec["targets"]:
        hermes_notes = lib.get("hermes/readme")
        readme += "\n" + hermes_notes.body
        templates.append(hermes_notes.ref)
    return readme, templates


def _manifest_entry(f: RenderedFile) -> dict[str, Any]:
    entry: dict[str, Any] = {"path": f.path, "kind": f.kind, "origin": f.origin, "target": f.target, "sha256": _sha(f.content)}
    if f.templates:
        entry["templates"] = sorted(f.templates)
    if f.user_owned or f.origin != "template":
        entry["userOwned"] = True
    return entry


def _build_manifest(spec: dict[str, Any], result: RenderResult, readme_path: str, readme: str,
                    readme_templates: list[str]) -> dict[str, Any]:
    entries = [_manifest_entry(f) for f in result.files if f.changed]
    entries.append({"path": readme_path, "kind": "doc", "origin": "template", "target": "shared", "sha256": _sha(readme),
                    "templates": sorted(readme_templates)})
    manifest = {"schemaVersion": SCHEMA_VERSION, "tailorkitVersion": __version__,
                "templateLibraryVersion": TEMPLATE_LIBRARY_VERSION, "targets": sorted(spec["targets"]),
                "files": sorted(entries, key=lambda e: e["path"]), "roster": sorted(result.roster)}
    errors = validation_errors(load_schema(MANIFEST_SCHEMA), manifest)
    if errors:
        raise ValueError("invalid manifest: " + "; ".join(errors[:3]))
    return manifest


def _environment_issues(spec: dict[str, Any], root: SafeRoot | None) -> list[Issue]:
    """Problems with the project folder itself (not with the generated files)."""
    if root is None:
        if spec["project"]["path"]:
            return [Issue("warning", "project-unreadable", "", "project path not readable: merge conflicts could not be detected")]
        return []
    if "hermes" not in spec["targets"]:
        return []
    return [Issue("warning", "hermes-context-shadowed", name, f"Hermes loads {name} instead of AGENTS.md")
            for name in HERMES_SHADOWING_FILES if root.exists(name)]


def _codebase_map_file(spec: dict[str, Any], result: RenderResult) -> None:
    """Add code_graph/codebase-map.md when the built-in map is chosen; a failure only costs a warning."""
    if spec["options"].get("codebaseMap") != "builtin":
        return
    path = spec["project"]["path"]
    if not path:
        result.warnings.append("Codebase map skipped: no project path.")
        return
    from .codemap import build_map, render_markdown
    from .codemap.builder import default_cache_dir
    from .codemap.render import git_commit
    try:
        markdown, warnings = render_markdown(build_map(path, cache_dir=default_cache_dir()), CODEMAP_BUDGET_TOKENS, None, git_commit(path))
    except (OSError, ScanError, ValueError) as exc:
        result.warnings.append(f"Codebase map skipped: {exc}")
        return
    result.warnings.extend(f"Codebase map: {w}" for w in warnings)
    result.files.append(RenderedFile(CODEMAP_PATH, markdown, "doc", "shared"))
    result.files.sort(key=lambda f: f.path)
    # the estimates were computed before this file existed
    count = tokens(markdown)
    result.estimates.setdefault("files", {})[CODEMAP_PATH] = count
    result.estimates["total"] = result.estimates.get("total", 0) + count


def _vendored_tool(result: RenderResult, move: Callable[[str], str]) -> dict[str, str]:
    """The standalone refresh script, shipped only with a codebase map."""
    if CODEMAP_PATH not in {f.path for f in result.files}:
        return {}
    from .codemap.vendor import vendor_files
    return {move(p): move(t) for p, t in vendor_files(CODEMAP_BUDGET_TOKENS)}


def _tool_files(tool_files: dict[str, str], result: RenderResult, root: SafeRoot | None, move: Callable[[str], str]) -> dict[str, str]:
    """An earlier copy of our script is replaced, so every export holds the whole tool. A script the project wrote
    itself at that path is left alone, and then nothing of the tool is shipped."""
    if not tool_files:
        return {}
    from .codemap.vendor import SCRIPT_MARKER
    script = move(SCRIPT_PATH)
    exists, old = _existing_text(root, script)
    if exists and (old is None or not old.startswith(SCRIPT_MARKER)):
        result.warnings.append(f"Codebase map: `{script}` is your own file, so the re-scan script was not added.")
        return {}
    return dict(tool_files)


def _with_locked(text: str, locked: list[str]) -> str:
    """The user's text, with the locked rules put back if any of them was removed or changed."""
    text = text.rstrip("\n") + "\n"
    if all(block in text for block in locked):
        return text
    return "\n\n".join([LOCKED_RE.sub("", text).rstrip("\n"), *locked]) + "\n"


def _apply_file_edits(spec: dict[str, Any], result: RenderResult) -> None:
    """Replace the context files the user rewrote, keeping what was suggested so that it can be shown and restored."""
    edits = spec.get("fileEdits") or {}
    for f in result.files:
        if f.path not in EDITABLE_FILES:
            continue
        f.suggested = f.content
        if f.path in edits:
            f.content, f.user_owned = _with_locked(edits[f.path]["text"], f.locked), True
            result.estimates["files"][f.path] = tokens(f.content)
    result.estimates["total"] = sum(result.estimates["files"].values())


def _file_edit_issues(spec: dict[str, Any], result: RenderResult) -> list[Issue]:
    files = {f.path: f for f in result.files if f.suggested is not None}
    issues = []
    for path, edit in (spec.get("fileEdits") or {}).items():
        f = files.get(path)
        if f is None:
            issues.append(Issue("warning", "edit-not-applied", path, "you edited this file, but this toolkit does not generate it"))
            continue
        if edit["base"] != f.suggested:
            issues.append(Issue("warning", "edit-outdated", path,
                                "the suggested text changed after you edited this file: your text is used"))
        if any(block not in edit["text"] for block in f.locked):
            issues.append(Issue("warning", "locked-restored", path, "locked rules were removed or changed, so they were put back"))
    return issues


def _add_refresh_hooks(spec: dict[str, Any], result: RenderResult, tool_files: dict[str, str],
                       root: SafeRoot | None) -> tuple[list[Issue], str]:
    """Claude Code runs hooks itself, so the map is refreshed whether or not the model remembers to.

    Returns the issues and the README note. Without our script there is nothing to run."""
    if not any(path.endswith("/refresh.py") for path in tool_files):
        return [], ""
    note = (f"\n## Keeping the codebase map current\n\nInstall the libraries once, or the map is never refreshed: "
            f"`{INSTALL_COMMAND if 'claude-code' in spec['targets'] else for_targets(spec['targets'])(INSTALL_COMMAND)}`\n")
    if "claude-code" not in spec["targets"]:
        return [], note + "\nHermes cannot run a hook from the project, so the refresh depends on the agent following AGENTS.md.\n"
    path = extensions.SETTINGS_PATH
    current = next((f for f in result.files if f.path == path), None)
    settings = json.loads(current.content) if current else {"hooks": {}}
    for event in REFRESH_EVENTS:
        settings["hooks"].setdefault(event, []).append({"hooks": [{"type": "command", "command": HOOK_COMMAND}]})
    content = json.dumps(settings, indent=2, ensure_ascii=False) + "\n"
    if current:
        current.content = content
    else:
        result.files.append(RenderedFile(path, content, "hook", "claude-code", user_owned=True))
        result.files.sort(key=lambda f: f.path)
        result.estimates["files"][path] = 0   # configuration, not read into a context
    note += f"\nThe hooks in `{path}` refresh the map when a session starts, before each prompt and after each turn.\n"
    if root is None or not root.exists(path):
        return [], note
    note += (f"You already have a `{path}`, which was not opened. **The map is not refreshed automatically until you merge** "
             f"the `hooks` of `{_merge_path(path)}` into it.\n")
    return [Issue("warning", "map-refresh-inactive", path,
                  "you already have this file: merge the hooks from _merge/ into it, or the codebase map is not refreshed")], note


def refresh_hooks(tk: Toolkit) -> list[dict[str, Any]]:
    """The map refresh hooks of this toolkit, described like the user's own so that the Studio can show them."""
    settings = next((f.content for f in tk.result.files if f.path == extensions.SETTINGS_PATH), "")
    if json.dumps(HOOK_COMMAND)[1:-1] not in settings:
        return []
    handler = {"type": "command", "command": f"{REFRESH_COMMAND} --hook"}
    return [{"name": name, "event": event, "handler": handler, "builtin": True}
            for event, name in zip(REFRESH_EVENTS, ("codemap-session-start", "codemap-before-prompt", "codemap-after-turn"), strict=True)]


def render_toolkit(spec: dict[str, Any]) -> Rendered:
    own, skipped = read_imported(spec)
    uploaded = upload_sources(spec)
    # an upload takes the place of the project's item of the same name
    names = {(s.kind == "agent", s.name) for s in uploaded}
    sources = uploaded + [s for s in own if (s.kind == "agent", s.name) not in names]
    plan, notes = plan_toolkit(spec, imported=sources)
    notes += skipped
    errors = validation_errors(subschema(SPEC_SCHEMA, "Plan"), plan)
    if errors:
        raise ValueError("planner produced an invalid plan: " + "; ".join(errors[:3]))
    spec = {**spec, "plan": plan}
    drawn = flow.resolve(plan)   # the plan keeps every link the user drew; files only get the ones that work
    result = render(spec, drawn)
    bodies = _add_imported(drawn, result, sources, bool(own))
    _add_upload_files(spec, drawn, result)
    _close_removed_links(drawn, result)
    result.files = extensions.add_to(spec, result.files, result.estimates, result.warnings)
    _codebase_map_file(spec, result)
    move = for_targets(spec["targets"])
    tool_files = _vendored_tool(result, move)
    _relocate_result(result, move)
    return Rendered(spec, notes, result, tool_files, bodies, bool(own))


def package(rendered: Rendered) -> Toolkit:
    """Fit a rendered toolkit to the project as it is now: clashes, diffs, README, manifest and checks."""
    spec, plan = rendered.spec, rendered.spec["plan"]
    result = copy.deepcopy(rendered.result)
    root = _open_project(spec["project"]["path"])
    move = for_targets(spec["targets"])
    tool_files = _tool_files(rendered.tool_files, result, root, move)
    context_issues: list[Issue] = []
    if rendered.own_setup:   # no context file of ours is written for a project with its own setup
        map_note = _add_map_instructions(spec, result, root, move)
    else:
        context_issues, map_note = _keep_own_context(spec, result, root, move)
    refresh_issues, refresh_note = _add_refresh_hooks(spec, result, tool_files, root)
    context_issues += refresh_issues
    map_note += refresh_note
    _apply_file_edits(spec, result)   # last: what the user typed is exported as typed

    shipped = [f for f in result.files if f.changed]
    known = {i["path"] for i in spec.get("existingToolkit", [])}
    zip_files, conflicts, diffs = _place_files(shipped, root, known, move, unreadable=bool(spec["project"]["path"]),
                                              project_path=spec["project"]["path"])
    zip_files.update(tool_files)
    readme, readme_templates = _render_readme(spec, result, conflicts)
    readme = move(readme) + extensions.readme_notes(spec, conflicts) + map_note + _left_in_project(spec, result)
    readme_path, manifest_path = move(README_PATH), move(MANIFEST_PATH)
    manifest = _build_manifest(spec, result, readme_path, readme, readme_templates)
    zip_files[readme_path] = readme
    zip_files[manifest_path] = json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"

    generated_docs = {p: t for p, t in zip_files.items() if p in (readme_path, move(MERGE_REPORT), manifest_path) or p in tool_files}
    issues = validate(spec, plan, result, extra_text=generated_docs) + _environment_issues(spec, root)
    issues += context_issues + _file_edit_issues(spec, result)
    issues += [Issue("error", "literal-key", n, "a key seems to be written into it: use ${VARIABLE} instead")
               for n in extensions.literal_keys(spec)]
    issues += [Issue("warning", "hook-script-missing", p, "a hook runs this script, but neither the toolkit nor your project has it")
               for p in extensions.missing_scripts(spec) if root is None or not root.exists(p)]
    return Toolkit(spec, plan, rendered.notes, result, issues, conflicts, zip_files, manifest, tool_files, diffs,
                   rendered.bodies, rendered.own_setup)


def build_toolkit(spec: dict[str, Any]) -> Toolkit:
    return package(render_toolkit(spec))


def download_name(spec: dict[str, Any], version: int | None = None) -> str:
    name = (spec["project"].get("name") or "project").replace("/", "-")[:40]
    mark = "" if version is None else f"-v{version}"
    return f"tailorkit-{name}{mark}-{datetime.now().strftime('%Y%m%d-%H%M%S')}.zip"


def export_zip(tk: Toolkit) -> bytes:
    if tk.blocked:
        raise ExportBlocked(tk.issues)
    move = for_targets(tk.spec["targets"])
    allowed = ({f.path for f in tk.result.files} | set(tk.tool_files) | {move(_merge_path(f.path)) for f in tk.result.files}
               | {move(README_PATH), move(MANIFEST_PATH), move(MERGE_REPORT)})
    stray = set(tk.zip_files) - allowed
    if stray:
        raise ExportBlocked([Issue("error", "unexpected-file", p, "file outside the output list") for p in sorted(stray)])
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for path in sorted(tk.zip_files):
            info = zipfile.ZipInfo(path, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            # hooks run their scripts directly, and an upload does not keep the mode
            script = "hooks" in PurePosixPath(path).parts[:-1] and not path.endswith((".md", ".json", ".diff"))
            info.external_attr = (0o755 if script or tk.zip_files[path].startswith("#!") else 0o644) << 16
            z.writestr(info, tk.zip_files[path].encode("utf-8"))
    data = buf.getvalue()
    if len(data) > MAX_ZIP_BYTES:
        raise ExportBlocked([Issue("error", "zip-too-large", "", f"zip is {len(data)} bytes (limit {MAX_ZIP_BYTES})")])
    return data


def write_zip_atomic(data: bytes, out: Path) -> Path:
    """Write the zip to a candidate file next to `out`, verify it, then atomically replace `out`.

    A failed check leaves any existing `out` untouched (last-known-good is preserved)."""
    out = Path(out)
    fd, tmp_name = tempfile.mkstemp(prefix=out.name + ".", suffix=".tmp", dir=out.resolve().parent)
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        with zipfile.ZipFile(tmp) as z:
            bad = z.testzip()
        if bad is not None:
            raise ExportBlocked([Issue("error", "zip-corrupt", bad, "candidate zip failed its integrity check")])
        os.replace(tmp, out)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    return out

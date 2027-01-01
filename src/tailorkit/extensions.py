"""Hooks and MCP servers the user uploads or writes: `.claude/settings.json`, `.mcp.json` and the hook scripts.

Both files may hold keys, so the project's copies are never opened, and no literal env or header value is written:
each becomes a `${VAR}` reference. Only Claude Code is covered."""
from __future__ import annotations

import json
import re
from importlib import resources
from pathlib import PurePosixPath
from typing import Any

import yaml

from .renderers import RenderedFile
from .renderers.common import tokens
from .scanner import manifests
from .scanner.safefs import SafeRoot

SETTINGS_PATH = ".claude/settings.json"
MCP_PATH = ".mcp.json"
HOOKS_DIR = ".claude/hooks/"
PRIVATE_KINDS = ("hook", "mcp")   # never run in a benchmark; their project copies are never read
SETTINGS_NAMES = ("settings.json", "settings.local.json", "hooks.json")
MCP_NAMES = (".mcp.json", "mcp.json")
HANDLER_TYPES = ("command", "http", "mcp_tool", "prompt", "agent")
EVENT_RE = re.compile(r"^[A-Za-z]{1,64}$")
SERVER_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_SCRIPT_REF = re.compile(r"\.claude/hooks/([\w./-]+)")
_AUTH_SCHEME = re.compile(r"^(Bearer|Basic|Token) ", re.IGNORECASE)


def _var(*parts: str) -> str:
    name = re.sub(r"[^A-Za-z0-9]+", "_", "_".join(parts)).strip("_").upper()
    return name if name and not name[0].isdigit() else f"VAR_{name}"


def mask(config: dict[str, Any], name: str) -> tuple[dict[str, Any], list[str]]:
    """`config` without literal env and header values, and the names of the ones replaced."""
    out, replaced = dict(config), []
    for section in ("env", "headers"):
        values = config.get(section)
        if not isinstance(values, dict):
            continue
        safe = {}
        for key, value in values.items():
            text = str(value)
            if not text or "${" in text:
                safe[key] = text
                continue
            var = _var(key) if section == "env" else _var(name, key)
            scheme = _AUTH_SCHEME.match(text) if section == "headers" else None
            safe[key] = f"{scheme.group(0) if scheme else ''}${{{var}}}"
            replaced.append(f"{section}.{key} -> ${{{var}}}")
        out[section] = safe
    return out, replaced


def library() -> list[dict[str, Any]]:
    """The ready-made hooks and servers, each with the page it was copied from."""
    return yaml.safe_load(resources.files("tailorkit").joinpath("library/extensions.yaml").read_text("utf-8"))


def suggest(path: str, autonomy: str | None = None) -> list[dict[str, str]]:
    """Library entries that fit this project, each with what speaks for it. Only entries with a sign in the project
    (or the team's answers) are offered; personal ones, such as notifications, never are."""
    root = SafeRoot(path)
    walk = root.walk()
    names = {PurePosixPath(f.rel).name for f in walk.files}
    deps: dict[str, str] = {}   # dependency -> the manifest that names it
    for f in walk.files:
        p = PurePosixPath(f.rel)
        if p.name in manifests.MANIFEST_NAMES and len(p.parts) <= root.options.max_manifest_depth + 1:
            if manifest := manifests.parse(root, f.rel, []):
                for dep in manifest.deps:
                    deps.setdefault(dep, f.rel)
    found: list[dict[str, str]] = []

    def offer(entry: str, reason: str) -> None:
        found.append({"id": entry, "reason": reason})

    config = next((n for n in sorted(names) if n.startswith((".prettierrc", "prettier.config."))), None)
    if "prettier" in deps:
        offer("prettier-format", f"Prettier is a dependency in {deps['prettier']}")
    elif config:
        offer("prettier-format", f"The project has {config}")
    # by name only: none of these is opened
    kept = [n for n in (".env", "package-lock.json") if n in names or root.exists(n)]
    if kept:
        offer("protect-files", f"The project has {' and '.join(kept)}, which this keeps Claude from editing")
    if autonomy == "ask-on-risk":
        offer("block-rm", "Your team lets Claude write without asking each time")
    if root.exists(".github"):
        offer("github", "The project has a .github folder")
    if sentry := next((d for d in sorted(deps) if d.startswith("@sentry/") or d in ("sentry-sdk", "sentry")), None):
        offer("sentry", f"{sentry} is a dependency in {deps[sentry]}")
    return found


# ---------- reading uploads ----------
def is_config_file(path: str) -> bool:
    return PurePosixPath(path).name in SETTINGS_NAMES + MCP_NAMES


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:64].strip("-")


def _hook_name(event: str, matcher: str, handler: dict[str, Any], used: set[str]) -> str:
    script = _SCRIPT_REF.search(str(handler.get("command", "")))
    base = _slug(PurePosixPath(script.group(1)).stem if script else f"{event}-{matcher}") or "hook"
    name, number = base, 2
    while name in used:
        name, number = f"{base[:60]}-{number}", number + 1
    used.add(name)
    return name


def _hooks_in(data: dict[str, Any], source: str, used: set[str], skipped: list[str]) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    events = data.get("hooks")
    if not isinstance(events, dict):
        return found
    for event, groups in events.items():
        for group in groups if isinstance(groups, list) else []:
            if not isinstance(group, dict) or not EVENT_RE.match(str(event)):
                skipped.append(f"{source}: a {str(event)[:40]} entry has an unknown shape")
                continue
            matcher = str(group.get("matcher") or "")
            for handler in group.get("hooks") or []:
                if not isinstance(handler, dict) or handler.get("type") not in HANDLER_TYPES:
                    skipped.append(f"{source}: a {event} hook has no known type")
                    continue
                name = _hook_name(event, matcher, handler, used)
                safe, replaced = mask(handler, name)
                skipped.extend(f"{source}: value not kept, {r}" for r in replaced)
                hook = {"name": name, "event": event, "handler": safe, "source": source}
                if matcher:
                    hook["matcher"] = matcher
                found.append(hook)
    return found


def _servers_in(data: dict[str, Any], source: str, skipped: list[str]) -> list[dict[str, Any]]:
    servers = data.get("mcpServers")
    found = []
    for name, config in servers.items() if isinstance(servers, dict) else []:
        if not SERVER_RE.match(str(name)) or not isinstance(config, dict) or not (config.get("command") or config.get("url")):
            skipped.append(f"{source}: MCP server {str(name)[:40]} has an unknown shape")
            continue
        safe, replaced = mask(config, name)
        skipped.extend(f"{source}: value not kept, {name} {r}" for r in replaced)
        found.append({"name": name, "config": safe, "source": source})
    return found


def _script_name(path: str) -> str | None:
    """`a/.claude/hooks/x/y.sh` or `hooks/x/y.sh` -> `x/y.sh`; a file picked on its own keeps its name."""
    parts = PurePosixPath(path).parts
    if len(parts) == 1:
        return None if path.endswith((".md", ".json")) else path
    if "hooks" not in parts[:-1]:
        return None
    at = len(parts) - 2 - parts[:-1][::-1].index("hooks")
    return "/".join(parts[at + 1:])


def parse(texts: dict[str, str], skipped: list[str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], set[str]]:
    """Hooks, MCP servers and the paths consumed, from the uploaded files. Nothing else in a settings file is taken."""
    hooks: list[dict[str, Any]] = []
    servers: dict[str, dict[str, Any]] = {}
    used_names: set[str] = set()
    consumed: set[str] = set()
    for path, text in sorted(texts.items()):
        if not is_config_file(path):
            continue
        consumed.add(path)
        try:
            data = json.loads(text)
        except ValueError:
            skipped.append(f"{path}: not valid JSON")
            continue
        if not isinstance(data, dict):
            skipped.append(f"{path}: no hooks or MCP servers in it")
            continue
        new_hooks, new_servers = _hooks_in(data, path, used_names, skipped), _servers_in(data, path, skipped)
        if not new_hooks and not new_servers:
            skipped.append(f"{path}: no hooks or MCP servers in it")
        elif ignored := sorted(set(data) - {"hooks", "mcpServers", "$schema", "description"}):
            skipped.append(f"{path}: only hooks and MCP servers are taken, not {', '.join(ignored)[:200]}")
        hooks += new_hooks
        servers.update({s["name"]: s for s in new_servers})
    scripts = {name: (path, text) for path, text in texts.items() if path not in consumed and (name := _script_name(path))}
    for hook in hooks:
        wanted = _SCRIPT_REF.findall(str(hook["handler"].get("command", "")) + " " + " ".join(map(str, hook["handler"].get("args", []))))
        files = [{"path": n, "text": scripts[n][1]} for n in dict.fromkeys(wanted) if n in scripts]
        if files:
            hook["files"] = files
            consumed.update(scripts[f["path"]][0] for f in files)
    return hooks, list(servers.values()), consumed


# ---------- writing the toolkit ----------
def _active(spec: dict[str, Any], key: str) -> list[dict[str, Any]]:
    if "claude-code" not in spec["targets"]:
        return []
    return [i for i in spec.get(key, []) if i.get("status", "active") == "active"]


def active_hooks(spec: dict[str, Any]) -> list[dict[str, Any]]:
    return _active(spec, "hooks")


def active_servers(spec: dict[str, Any]) -> list[dict[str, Any]]:
    return list({s["name"]: s for s in _active(spec, "mcpServers")}.values())


def _json(data: dict[str, Any]) -> str:
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def _settings(hooks: list[dict[str, Any]]) -> str:
    events: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for h in hooks:
        events.setdefault(h["event"], {}).setdefault(h.get("matcher", ""), []).append(mask(h["handler"], h["name"])[0])
    return _json({"hooks": {event: [({"matcher": matcher} if matcher else {}) | {"hooks": handlers}
                                    for matcher, handlers in groups.items()]
                            for event, groups in events.items()}})


def _file(path: str, content: str, kind: str) -> RenderedFile:
    return RenderedFile(path, content, kind, "claude-code", origin="custom", user_owned=True)


def render_files(spec: dict[str, Any]) -> list[RenderedFile]:
    files: dict[str, RenderedFile] = {}
    if hooks := active_hooks(spec):
        files[SETTINGS_PATH] = _file(SETTINGS_PATH, _settings(hooks), "hook")
        for h in hooks:
            for f in h.get("files", []):
                files[HOOKS_DIR + f["path"]] = _file(HOOKS_DIR + f["path"], f["text"], "doc")
    if servers := active_servers(spec):
        config = {s["name"]: mask(s["config"], s["name"])[0] for s in sorted(servers, key=lambda s: s["name"])}
        files[MCP_PATH] = _file(MCP_PATH, _json({"mcpServers": config}), "mcp")
    return list(files.values())


def _with_tools(content: str, extra: list[str]) -> str:
    """`content` with `extra` added to its `tools` frontmatter. Without that key an agent already has every tool."""
    parts = re.match(r"(---\r?\n)(.*?)(\r?\n---\r?\n.*)", content, re.DOTALL)
    if not parts:
        return content
    head = parts.group(2)
    line = re.search(r"(?m)^tools:[ \t]*([^\r\n]*)", head)
    if not line:
        return content
    value = line.group(1).strip()
    new = [t for t in extra if t not in head]
    if not new:
        return content
    if not value:   # a block list
        block = re.compile(r"(?:\r?\n([ \t]*)-[^\r\n]*)+").match(head, line.end())
        if not block:
            return content
        head = head[:block.end()] + "".join(f"\n{block.group(1)}- {t}" for t in new) + head[block.end():]
    else:
        added = ", ".join(new)
        if value[-1] in "]\"'":
            changed = f"{value[:-1]}, {added}{value[-1]}"
        else:
            changed = f"{value}, {added}"
        head = f"{head[:line.start()]}tools: {changed}{head[line.end():]}"
    return parts.group(1) + head + parts.group(3)


def grant_servers(spec: dict[str, Any], files: list[RenderedFile]) -> list[RenderedFile]:
    """Let the agents picked for a server use its tools. Returns the files that changed."""
    grants: dict[str, list[str]] = {}
    for s in active_servers(spec):
        for agent in s.get("agents", []):
            grants.setdefault(f"agent:{agent}", []).append(f"mcp__{s['name']}__*")
    changed = []
    for f in files:
        if f.target != "claude-code" or f.item not in grants:
            continue
        content = _with_tools(f.content, grants[f.item])
        if content != f.content:
            f.content, f.changed = content, True
            changed.append(f)
    return changed


def add_to(spec: dict[str, Any], files: list[RenderedFile], estimates: dict[str, Any], warnings: list[str]) -> list[RenderedFile]:
    """The toolkit's files with the hooks and MCP servers in them."""
    if (spec.get("hooks") or spec.get("mcpServers")) and "claude-code" not in spec["targets"]:
        warnings.append("Hooks and MCP servers are written for Claude Code only, so they are not in this toolkit.")
    granted = grant_servers(spec, files)
    extras = render_files(spec)
    if not extras and not granted:
        return files
    paths = {f.path for f in extras}
    counts = estimates.setdefault("files", {})
    counts.update({f.path: tokens(f.content) for f in granted})
    counts.update({f.path: 0 for f in extras})   # configuration, not read into a context
    estimates["total"] = sum(counts.values())
    return sorted([f for f in files if f.path not in paths] + extras, key=lambda f: f.path)


def missing_scripts(spec: dict[str, Any]) -> list[str]:
    """Scripts a hook runs that the toolkit does not bring."""
    wanted: list[str] = []
    for h in active_hooks(spec):
        have = {f["path"] for f in h.get("files", [])}
        command = str(h["handler"].get("command", "")) + " " + " ".join(map(str, h["handler"].get("args", [])))
        wanted += [HOOKS_DIR + n for n in _SCRIPT_REF.findall(command) if n not in have]
    return sorted(set(wanted))


def readme_notes(spec: dict[str, Any], conflicts: list[str]) -> str:
    text = ""
    hooks, servers = active_hooks(spec), active_servers(spec)
    if hooks:
        text += "\n## Hooks\n\nThey run on your machine without asking. Read each one before you use it.\n\n"
        for h in hooks:
            handler = h["handler"]
            what = handler.get("command") or handler.get("url") or handler.get("prompt") or handler.get("tool") or handler["type"]
            on = f" on `{h['matcher']}`" if h.get("matcher") else ""
            shown = " ".join(str(what).split()).replace("`", "'")
            text += f"- {h['event']}{on}: `{shown}`\n"
        if SETTINGS_PATH in conflicts:
            text += ("\nYou already have `.claude/settings.json`. It was not opened: copy the `hooks` entries of "
                     "`.claude/_merge/settings.json` into it by hand.\n")
    if servers:
        text += "\n## MCP servers\n\n" + "".join(f"- `{s['name']}`\n" for s in servers)
        written = "".join(f.content for f in render_files(spec) if f.kind == "mcp")
        if names := sorted(set(re.findall(r"\$\{([A-Za-z_]\w*)\}", written))):
            text += "\nSet these environment variables before starting Claude Code: " + ", ".join(f"`{n}`" for n in names) + ".\n"
        if MCP_PATH in conflicts:
            text += ("\nYou already have `.mcp.json`. It was not opened: copy the `mcpServers` entries of "
                     "`.claude/_merge/.mcp.json` into it by hand.\n")
    return text

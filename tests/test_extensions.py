"""Hooks and MCP servers: upload, export (checked in the zip itself) and the project's own files."""
from __future__ import annotations

import base64
import io
import json
import zipfile

from tailorkit.bundle import build_toolkit, export_zip
from tailorkit.extensions import _with_tools, library, suggest
from tailorkit.scanner import scan_project
from tailorkit.spec import build_spec
from tailorkit.uploads import parse_upload

SETTINGS = {
    "env": {"API_KEY": "literal-env"},
    "permissions": {"allow": ["Bash"]},
    "hooks": {"PostToolUse": [{"matcher": "Edit|Write", "hooks": [{"type": "command", "command": ".claude/hooks/fmt.sh"}]}]},
}
MCP = {"mcpServers": {"gh": {"type": "http", "url": "https://example.com/mcp", "headers": {"Authorization": "Bearer literal-token"}},
                      "db": {"command": "npx", "args": ["db"], "env": {"DB_URL": "postgres://literal", "KEEP": "${OTHER}"}}}}


def _file(path: str, text: str) -> dict[str, str]:
    return {"path": path, "data": base64.b64encode(text.encode()).decode()}


def _uploaded() -> dict:
    return parse_upload([_file(".claude/settings.json", json.dumps(SETTINGS)), _file(".mcp.json", json.dumps(MCP)),
                         _file(".claude/hooks/fmt.sh", "#!/bin/sh\necho ok\n")])


def _spec(tmp_path, **extra) -> dict:
    (tmp_path / "app.py").write_text("print(1)\n")
    spec = build_spec(scan_project(str(tmp_path)), str(tmp_path))
    return {**spec, **extra}


def _zip(spec: dict) -> dict[str, str]:
    with zipfile.ZipFile(io.BytesIO(export_zip(build_toolkit(spec)))) as z:
        return {n: z.read(n).decode() for n in z.namelist()}


def test_upload_takes_only_hooks_and_servers_and_no_literal_values():
    found = _uploaded()
    assert [h["name"] for h in found["hooks"]] == ["fmt"]
    assert found["hooks"][0]["files"] == [{"path": "fmt.sh", "text": "#!/bin/sh\necho ok\n"}]
    assert "literal" not in json.dumps([found["hooks"], found["mcpServers"]])
    servers = {s["name"]: s["config"] for s in found["mcpServers"]}
    assert servers["gh"]["headers"] == {"Authorization": "Bearer ${GH_AUTHORIZATION}"}
    assert servers["db"]["env"] == {"DB_URL": "${DB_URL}", "KEEP": "${OTHER}"}
    assert any("not env, permissions" in s for s in found["skipped"])


def test_a_script_picked_on_its_own_goes_with_its_hook():
    found = parse_upload([_file("settings.json", json.dumps(SETTINGS)), _file("fmt.sh", "#!/bin/sh\n")])
    assert found["hooks"][0]["files"] == [{"path": "fmt.sh", "text": "#!/bin/sh\n"}]


def test_zip_holds_hooks_servers_and_grants_the_agent(tmp_path):
    found = _uploaded()
    plan_agent = build_toolkit(_spec(tmp_path)).plan["agents"][0]["name"]
    servers = [{**found["mcpServers"][0], "agents": [plan_agent]}]
    files = _zip(_spec(tmp_path, hooks=found["hooks"], mcpServers=servers))
    assert json.loads(files[".claude/settings.json"]) == {"hooks": SETTINGS["hooks"]}
    assert files[".claude/hooks/fmt.sh"].startswith("#!/bin/sh")
    name = servers[0]["name"]
    assert list(json.loads(files[".mcp.json"])["mcpServers"]) == [name]
    assert f"mcp__{name}__*" in files[f".claude/agents/{plan_agent}.md"].split("---")[1]
    assert "## Hooks" in files[".claude/README-INSTALL.md"]


def test_disabled_ones_stay_out(tmp_path):
    found = _uploaded()
    off = [{**h, "status": "disabled"} for h in found["hooks"]]
    files = _zip(_spec(tmp_path, hooks=off, mcpServers=[{**s, "status": "disabled"} for s in found["mcpServers"]]))
    assert not {".claude/settings.json", ".mcp.json", ".claude/hooks/fmt.sh"} & set(files)


def test_the_projects_own_files_are_not_read_or_replaced(tmp_path):
    (tmp_path / ".claude").mkdir()
    (tmp_path / ".claude/settings.json").write_text('{"env": {"TOKEN": "project-secret"}}')
    (tmp_path / ".mcp.json").write_text('{"mcpServers": {"x": {"env": {"K": "project-secret"}}}}')
    found = _uploaded()
    files = _zip(_spec(tmp_path, hooks=found["hooks"], mcpServers=found["mcpServers"]))
    assert {".claude/_merge/settings.json", ".claude/_merge/.mcp.json"} <= set(files)
    assert not {".claude/settings.json", ".mcp.json"} & set(files)
    assert "project-secret" not in "".join(files.values())
    assert "copy the `hooks` entries" in files[".claude/README-INSTALL.md"]


def test_other_targets_and_missing_scripts_are_reported(tmp_path):
    hook = {"name": "x", "event": "Stop", "handler": {"type": "command", "command": "sh .claude/hooks/gone.sh"}}
    built = build_toolkit(_spec(tmp_path, hooks=[hook]))
    assert "hook-script-missing" in {i.code for i in built.issues}
    hermes = build_toolkit(_spec(tmp_path, hooks=[hook], targets=["hermes"]))
    assert not any(f.kind == "hook" for f in hermes.result.files)
    assert any("Claude Code only" in w for w in hermes.result.warnings)


def test_tools_are_added_to_every_frontmatter_form():
    for head, want in (("tools: Read, Grep", "tools: Read, Grep, mcp__a__*"), ("tools: [Read]", "tools: [Read, mcp__a__*]"),
                       ("tools:\n  - Read", "tools:\n  - Read\n  - mcp__a__*")):
        assert want in _with_tools(f"---\nname: x\n{head}\n---\nbody\n", ["mcp__a__*"])
    assert _with_tools("---\nname: x\n---\nbody\n", ["mcp__a__*"]) == "---\nname: x\n---\nbody\n"


def test_every_library_entry_exports(tmp_path):
    entries = library()
    hooks = [{**e["hook"], "name": e["id"]} for e in entries if e["type"] == "hook"]
    servers = [e["server"] for e in entries if e["type"] == "mcp"]
    spec = _spec(tmp_path, hooks=hooks, mcpServers=servers)
    built = build_toolkit(spec)
    assert not {i.code for i in built.issues if i.level == "error"}
    assert "hook-script-missing" not in {i.code for i in built.issues}
    files = _zip(spec)
    assert {".claude/hooks/protect-files.sh", ".claude/hooks/block-rm.sh"} <= set(files)
    assert list(json.loads(files[".mcp.json"])["mcpServers"]) == ["github", "notion", "sentry"]
    assert all(e["source"].startswith("https://code.claude.com/") for e in entries)


def test_suggestions_follow_the_project(tmp_path):
    assert suggest(str(tmp_path)) == []
    (tmp_path / "package.json").write_text('{"devDependencies": {"prettier": "3", "@sentry/node": "8"}}')
    (tmp_path / ".env").write_text("TOKEN=project-secret")
    (tmp_path / ".github").mkdir()
    found = suggest(str(tmp_path), "ask-on-risk")
    assert [s["id"] for s in found] == ["prettier-format", "protect-files", "block-rm", "github", "sentry"]
    assert set(s["id"] for s in found) <= {e["id"] for e in library()}
    assert "project-secret" not in json.dumps(found)
    assert "block-rm" not in {s["id"] for s in suggest(str(tmp_path), "ask-before-write")}

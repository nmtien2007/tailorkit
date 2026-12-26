from __future__ import annotations

import copy
import io
import json
import re
import zipfile

import pytest
from fastapi.testclient import TestClient

from tailorkit.api import create_app
from tailorkit.bundle import ExportBlocked, build_toolkit, export_zip
from tailorkit.library import SLOT_RE, load_library
from tailorkit.planner import plan_toolkit
from tailorkit.questions import apply_answers, build_questions
from tailorkit.renderers import UnsupportedTarget, render
from tailorkit.scanner import scan_project
from tailorkit.schemas import MANIFEST_SCHEMA, SPEC_SCHEMA, load_schema, subschema, validation_errors
from tailorkit.spec import build_spec, check_spec
from tailorkit.validator import validate
from tests.scanner.helpers import FIXTURES, make


def spec_for(tmp_path, fixture="node-nest-clean", *, size=3, confirm=True, **opts):
    make(tmp_path, FIXTURES[fixture])
    return build_spec(scan_project(tmp_path), str(tmp_path), team={"size": size, "review": "optional", "autonomy": "ask-before-write"},
                      options=opts or None, confirm_detected=confirm)


def names(plan, key):
    return {i["name"] for i in plan[key] if i["status"] == "active"}


# ---------- library ----------
def test_library_lint():
    lib = load_library()
    assert len(lib.all()) >= 35
    for t in lib.all():
        declared = set(t.get("slots", []))
        used = set(SLOT_RE.findall(t.body))
        assert used <= declared, f"{t.id}: undeclared slots {used - declared}"
        assert len(t.get("description", "")) <= 300, t.id
        if t.kind == "agent":
            assert set(t.get("requires", [])) >= {"core/agent-base", "core/report-format", "core/escalation"}, t.id
            extra = set(t.get("tools", [])) & {"Write", "Edit", "Bash"}
            assert extra <= set(t.get("toolReasons") or {}), f"{t.id}: write tools without reason"
        if t.id.startswith("core/"):
            assert t.locked_blocks, t.id
    ids = {t.id for t in lib.all()}
    for t in lib.all():
        assert set(t.get("requires", [])) <= ids


# ---------- planner ----------
def test_solo_uses_skills_not_agents(tmp_path):
    plan, _ = plan_toolkit(spec_for(tmp_path, size=1))
    assert names(plan, "agents") == {"reviewer", "wiki"}
    assert {"write-tests-following-conventions", "review-against-architecture", "migration-guard"} <= names(plan, "skills")


def test_small_team_agents_and_reasons(tmp_path):
    plan, _ = plan_toolkit(spec_for(tmp_path, size=4))
    assert {"reviewer", "tester", "architect", "wiki", "migration-guard"} == names(plan, "agents")
    assert all(i.get("reason") for i in plan["agents"])
    assert next(i for i in plan["agents"] if i["name"] == "reviewer")["tools"] == ["Read", "Grep", "Glob"]
    assert validation_errors(subschema(SPEC_SCHEMA, "Plan"), plan) == []


def test_unconfirmed_architecture_is_not_applied(tmp_path):
    spec = spec_for(tmp_path, confirm=False)
    plan, notes = plan_toolkit(spec)
    assert "architect" not in names(plan, "agents") and any("not confirmed" in n for n in notes)
    assert not any(f.path.startswith(".claude/rules/") for f in render(spec, plan).files)


def test_orchestrator_rules(tmp_path):
    spec = spec_for(tmp_path, "pnpm-monorepo", size=8)
    spec = apply_answers(spec, {"arch.style": "layered"})
    plan, _ = plan_toolkit(spec)
    assert plan["orchestrator"]["score"] == 2 and not plan["orchestrator"]["enabled"]  # size>=5 + monorepo
    spec["team"]["autonomy"] = "ask-on-risk"
    plan, _ = plan_toolkit(spec)
    assert plan["orchestrator"]["enabled"] and "orchestrator" in names(plan, "agents")
    spec["options"]["orchestrator"] = "off"
    assert not plan_toolkit(spec)[0]["orchestrator"]["enabled"]


def test_custom_items_survive_replan_and_enter_roster(tmp_path):
    spec = spec_for(tmp_path, "pnpm-monorepo", size=8, orchestrator="on")
    spec["plan"] = {"agents": [{"name": "payment-guard", "origin": "custom", "status": "active", "description": "Reviews changes in src/payment",
                                "whenToUse": "When the diff touches src/payment/**", "tools": ["Read", "Grep", "Glob"], "writeScope": []}],
                    "skills": [], "commands": [], "orchestrator": {"enabled": False, "reason": "x"}}
    tk = build_toolkit(spec)
    assert "agent:payment-guard" in tk.result.roster
    orch = tk.zip_files[".claude/agents/orchestrator.md"]
    assert "agent:payment-guard | when: When the diff touches src/payment/**" in orch
    assert not tk.blocked, [i for i in tk.issues if i.level == "error"]
    assert next(f for f in tk.result.files if f.path.endswith("payment-guard.md")).user_owned


def test_roster_desync_is_an_error(tmp_path):
    tk = build_toolkit(spec_for(tmp_path, "pnpm-monorepo", size=8, orchestrator="on"))
    orch = next(f for f in tk.result.files if f.item == "agent:orchestrator")
    orch.content = re.sub(r"(?m)^agent:reviewer .*\n", "", orch.content)
    issues = validate(tk.spec, tk.plan, tk.result)
    assert any(i.code == "roster-out-of-sync" for i in issues)


# ---------- renderer / validator ----------
def test_rendered_output_shape(tmp_path):
    tk = build_toolkit(spec_for(tmp_path))
    paths = {f.path for f in tk.result.files}
    assert {"CLAUDE.md", ".claude/agents/reviewer.md", ".claude/rules/clean-architecture.md", "docs/ai/wiki/index.md"} <= paths
    assert any(p.endswith("/test-gap/SKILL.md") for p in paths)
    implement = tk.zip_files[".claude/skills/implement/SKILL.md"]
    assert "disable-model-invocation: true" in implement and "`reviewer` agent" in implement
    skill = next(f for f in tk.result.files if f.path == ".claude/skills/review/SKILL.md")
    assert "disable-model-invocation: true" in skill.content
    assert not any(p.startswith(".claude/commands/") for p in paths)
    rule = next(f for f in tk.result.files if f.path.endswith("clean-architecture.md"))
    assert rule.content.startswith("---\npaths:") and "**/*.ts" in rule.content
    assert tk.result.files[0].content.count("\n") < 200 and len(next(f for f in tk.result.files if f.path == "CLAUDE.md").content.splitlines()) < 200
    assert not tk.blocked


def test_every_agent_has_protocol_and_valid_frontmatter(tmp_path):
    import yaml
    tk = build_toolkit(spec_for(tmp_path, size=12))
    for f in tk.result.files:
        if f.kind == "agent":
            assert "core/report-format" in f.content and "core/escalation" in f.content
            fm = yaml.safe_load(f.content.split("---\n")[1])
            assert fm["name"] and fm["description"] and fm["tools"]


def test_locked_region_tampering_detected(tmp_path):
    tk = build_toolkit(spec_for(tmp_path))
    f = next(f for f in tk.result.files if f.path == ".claude/agents/reviewer.md")
    f.content = f.content.replace("Stay inside your assigned scope.", "Do anything.")
    assert any(i.code == "locked-modified" for i in validate(tk.spec, tk.plan, tk.result))


def test_read_only_agent_with_write_tool_is_error(tmp_path):
    tk = build_toolkit(spec_for(tmp_path))
    f = next(f for f in tk.result.files if f.path == ".claude/agents/reviewer.md")
    f.content = f.content.replace("tools: Read, Grep, Glob", "tools: Read, Grep, Glob, Write")
    assert any(i.code in ("read-only-has-write", "tool-unjustified") for i in validate(tk.spec, tk.plan, tk.result))


def test_secret_in_output_blocks_export(tmp_path):
    spec = spec_for(tmp_path)
    spec = apply_answers(spec, {"quality.conventions": ["use key AKIAABCDEFGHIJKLMNOP for tests"]})
    tk = build_toolkit(spec)
    assert tk.blocked and any(i.code == "secret-in-output" for i in tk.issues)
    with pytest.raises(ExportBlocked):
        export_zip(tk)


def test_no_project_absolute_path_or_secret_file_content_in_zip(tmp_path):
    make(tmp_path, {".env": "SENTINEL_SECRET_123", "settings.json": "{}"})
    tk = build_toolkit(spec_for(tmp_path))
    data = export_zip(tk)
    z = zipfile.ZipFile(io.BytesIO(data))
    blob = "".join(z.read(n).decode() for n in z.namelist())
    assert str(tmp_path) not in blob and "SENTINEL_SECRET_123" not in blob


def test_unsupported_targets_fail_loudly(tmp_path):
    spec = spec_for(tmp_path)
    spec["targets"] = ["copilot"]
    with pytest.raises(UnsupportedTarget):
        build_toolkit(spec)


# ---------- Hermes ----------
def hermes_toolkit(tmp_path, targets=("hermes",), **kw):
    spec = spec_for(tmp_path, **kw)
    spec["targets"] = list(targets)
    return build_toolkit(spec)


def test_hermes_output_shape(tmp_path):
    import yaml
    tk = hermes_toolkit(tmp_path, size=4)
    assert not tk.blocked, [i for i in tk.issues if i.level == "error"]
    paths = {f.path for f in tk.result.files}
    assert {"AGENTS.md", ".agents/skills/reviewer/SKILL.md", ".agents/skills/review/SKILL.md",
            "docs/ai/rules/clean-architecture.md", "docs/ai/wiki/index.md"} <= paths
    assert not any(p.startswith((".claude/", ".hermes")) or p == "CLAUDE.md" for p in paths)
    for f in tk.result.files:
        assert ".claude/" not in f.content and "$ARGUMENTS" not in f.content, f.path
        if f.path.startswith(".agents/skills/"):
            fm = yaml.safe_load(f.content.split("---\n")[1])
            assert set(fm) == {"name", "description"} and f.path == f".agents/skills/{fm['name']}/SKILL.md"
        if f.kind == "agent":
            assert "core/report-format" in f.content and "core/escalation" in f.content
    context = tk.zip_files["AGENTS.md"]
    assert "delegate_task" in context and "## Safety rules" in context and "docs/ai/rules/clean-architecture.md" in context
    assert "hermes skills trust" in tk.zip_files["README-INSTALL.md"]
    assert any("not enforced" in w for w in tk.result.warnings)
    export_zip(tk)


def test_hermes_orchestrator_is_one_skill_with_roster(tmp_path):
    tk = hermes_toolkit(tmp_path, fixture="pnpm-monorepo", size=8, orchestrator="on")
    assert ".agents/skills/orchestrator/SKILL.md" not in tk.zip_files
    skill = next(f for f in tk.result.files if f.path == ".agents/skills/orchestrate/SKILL.md")
    assert "delegate_task" in skill.content and "agent:reviewer | " in skill.content
    assert not tk.blocked, [i for i in tk.issues if i.level == "error"]
    skill.content = re.sub(r"(?m)^agent:reviewer .*\n", "", skill.content)
    assert any(i.code == "roster-out-of-sync" for i in validate(tk.spec, tk.plan, tk.result))


def test_hermes_with_claude_code_shares_docs_once(tmp_path):
    tk = hermes_toolkit(tmp_path, ("claude-code", "hermes"))
    paths = [f.path for f in tk.result.files]
    assert len(paths) == len(set(paths))
    assert {"CLAUDE.md", "AGENTS.md", ".claude/skills/review/SKILL.md", ".agents/skills/review/SKILL.md"} <= set(paths)
    assert not tk.blocked, [i for i in tk.issues if i.level == "error"]
    manifest = json.loads(zipfile.ZipFile(io.BytesIO(export_zip(tk))).read(".claude/tailorkit/manifest.json"))
    assert manifest["targets"] == ["claude-code", "hermes"]


def test_hermes_name_clash_and_shadowing_context_are_reported(tmp_path):
    make(tmp_path, {".hermes.md": "mine"})
    spec = spec_for(tmp_path)
    spec["targets"] = ["hermes"]
    item = {"name": "guard", "origin": "custom", "status": "active", "description": "Reviews changes in the payment module",
            "whenToUse": "payment changes"}
    spec["plan"] = {"agents": [{**item, "tools": ["Read"], "writeScope": []}], "skills": [dict(item)], "commands": [],
                    "orchestrator": {"enabled": False, "reason": "x"}}
    tk = build_toolkit(spec)
    codes = {i.code for i in tk.issues}
    assert {"duplicate-name", "hermes-context-shadowed"} <= codes and tk.blocked


# ---------- export ----------
def test_zip_is_deterministic_and_manifest_valid(tmp_path):
    spec = spec_for(tmp_path)
    a, b = export_zip(build_toolkit(spec)), export_zip(build_toolkit(spec))
    assert a == b
    z = zipfile.ZipFile(io.BytesIO(a))
    manifest = json.loads(z.read(".claude/tailorkit/manifest.json"))
    assert validation_errors(load_schema(MANIFEST_SCHEMA), manifest) == []
    import hashlib
    for e in manifest["files"]:
        assert hashlib.sha256(z.read(e["path"])).hexdigest() == e["sha256"]
    assert all(".." not in n and not n.startswith("/") for n in z.namelist())


def test_existing_files_are_not_overwritten(tmp_path):
    make(tmp_path, {"CLAUDE.md": "# my own\n"})
    tk = build_toolkit(spec_for(tmp_path))
    names_ = zipfile.ZipFile(io.BytesIO(export_zip(tk))).namelist()
    assert "CLAUDE.md" not in names_ and ".claude/_merge/CLAUDE.md" in names_
    assert ".claude/MERGE-REPORT.md" in names_
    assert (tmp_path / "CLAUDE.md").read_text() == "# my own\n"  # project untouched


def test_own_agents_mean_nothing_else_is_generated(tmp_path):
    make(tmp_path, {"CLAUDE.md": "# my own\n", ".claude/agents/reviewer.md": "mine"})
    tk = build_toolkit(spec_for(tmp_path))
    names_ = zipfile.ZipFile(io.BytesIO(export_zip(tk))).namelist()
    assert names_ == [".claude/README-INSTALL.md", ".claude/tailorkit/manifest.json"]


def test_project_is_never_modified(tmp_path):
    spec = spec_for(tmp_path)
    before = sorted((str(p.relative_to(tmp_path)), p.stat().st_mtime_ns) for p in tmp_path.rglob("*"))
    export_zip(build_toolkit(spec))
    assert before == sorted((str(p.relative_to(tmp_path)), p.stat().st_mtime_ns) for p in tmp_path.rglob("*"))


# ---------- questions ----------
def test_questions_confirm_vs_ask(tmp_path):
    spec = spec_for(tmp_path, confirm=False)
    q = {x["id"]: x for x in build_questions(spec)}
    assert q["arch.style"]["mode"] == "confirm" and q["arch.style"]["suggested"] == "clean" and q["arch.style"]["evidence"]
    assert q["arch.ddd"]["mode"] == "ask"
    assert q["solid.max-function-lines"]["mode"] == "hidden"
    spec2 = apply_answers(spec, {"arch.solid": "strict"})
    assert {x["id"]: x for x in build_questions(spec2)}["solid.max-function-lines"]["mode"] == "ask"
    assert len([x for x in build_questions(spec2) if x["mode"] != "hidden"]) <= 15


def test_apply_answers_validation(tmp_path):
    spec = spec_for(tmp_path)
    with pytest.raises(ValueError):
        apply_answers(spec, {"arch.style": "spaghetti"})
    with pytest.raises(ValueError):
        apply_answers(spec, {"nope.nope": 1})
    out = apply_answers(spec, {"arch.solid": "strict", "structure.legacy": ["src/legacy/**"]})
    check_spec(out)
    assert out["architecture"]["forbiddenPaths"] == ["src/legacy/**"] and out["architecture"]["solid"]["confirmed"] is True


# ---------- API ----------
@pytest.fixture
def client():
    return TestClient(create_app(), base_url="http://127.0.0.1:8765")


def test_api_flow(client, tmp_path):
    make(tmp_path, FIXTURES["python-fastapi"])
    r = client.post("/api/scan", json={"path": str(tmp_path)})
    assert r.status_code == 200
    spec = r.json()["spec"]
    r = client.post("/api/preview", json={"spec": spec})
    assert r.status_code == 200 and r.json()["files"] and not r.json()["blocked"]
    r = client.post("/api/export", json={"spec": spec})
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    assert zipfile.ZipFile(io.BytesIO(r.content)).testzip() is None


@pytest.mark.parametrize("target, own, other", [("claude-code", (".claude/", "CLAUDE.md"), (".agents/", "AGENTS.md")),
                                                ("hermes", (".agents/", "AGENTS.md"), (".claude/", "CLAUDE.md"))])
def test_api_both_flows_stay_separate_with_relative_path(client, tmp_path, monkeypatch, target, own, other):
    make(tmp_path, FIXTURES["python-fastapi"])
    monkeypatch.chdir(tmp_path)
    spec = client.post("/api/scan", json={"path": ".", "targets": [target]}).json()["spec"]
    r = client.post("/api/export", json={"spec": spec})
    assert r.status_code == 200, r.text
    paths = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
    assert all(any(p.startswith(o) for p in paths) for o in own)
    assert not any(p.startswith(other) for p in paths)


def test_api_rejects_foreign_origin_and_host(client):
    assert client.get("/api/health", headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.get("/api/health", headers={"Origin": "http://localhost:5173"}).status_code == 200
    assert client.get("/api/health", headers={"Host": "evil.example"}).status_code == 403


def test_api_errors(client, tmp_path):
    assert client.post("/api/scan", json={"path": str(tmp_path / "missing")}).status_code == 400
    assert client.post("/api/scan", json={}).status_code == 422
    spec = copy.deepcopy(client.post("/api/scan", json={"path": str(tmp_path)}).json()["spec"])
    spec["targets"] = ["copilot"]
    assert client.post("/api/export", json={"spec": spec}).status_code == 501


def test_full_flow_uses_no_network(tmp_path, monkeypatch):
    import socket

    spec = spec_for(tmp_path)

    def boom(*a, **k):
        raise AssertionError("network used")

    monkeypatch.setattr(socket, "socket", boom)
    monkeypatch.setattr(socket, "create_connection", boom)
    export_zip(build_toolkit(spec))

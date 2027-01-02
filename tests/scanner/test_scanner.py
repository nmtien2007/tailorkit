from __future__ import annotations

import json
import re
import socket

import pytest

from tailorkit.scanner import ScanError, ScanOptions, scan_project
from tailorkit.schemas import SPEC_SCHEMA, subschema, validation_errors
from tests.scanner.helpers import FIXTURES, make, pkg, put

FACTS_SCHEMA = subschema(SPEC_SCHEMA, "ProjectFacts")
ARCH_SCHEMA = subschema(SPEC_SCHEMA, "Architecture")


@pytest.fixture(params=sorted(FIXTURES))
def scanned(request, tmp_path):
    make(tmp_path, FIXTURES[request.param])
    return request.param, scan_project(tmp_path)


def test_facts_and_architecture_match_schema(scanned):
    _, res = scanned
    assert validation_errors(FACTS_SCHEMA, res.facts) == []
    assert validation_errors(ARCH_SCHEMA, res.architecture) == []


def test_output_is_deterministic(tmp_path):
    make(tmp_path, FIXTURES["node-nest-clean"])
    a, b = scan_project(tmp_path).to_dict(), scan_project(tmp_path).to_dict()
    assert json.dumps(a, sort_keys=False) == json.dumps(b, sort_keys=False)


def test_nest_clean(tmp_path):
    make(tmp_path, FIXTURES["node-nest-clean"])
    r = scan_project(tmp_path)
    f = r.facts
    assert f["languages"][0]["name"] == "typescript"
    assert {"nestjs", "typeorm"} <= set(f["frameworks"])
    assert f["packageManagers"] == ["npm"]
    assert f["commands"] == {"build": "npm run build", "test": "npm test", "lint": "npm run lint", "run": "npm start"}
    assert f["tests"]["present"] and "jest" in f["tests"]["frameworks"]
    assert f["ci"] == ["github-actions"] and f["hasMigrations"]
    style = r.architecture["style"]
    assert style["value"] == "clean" and style["source"] == "detected" and style["confidence"] == 0.9 and "confirmed" not in style


def test_python_fastapi(tmp_path):
    make(tmp_path, FIXTURES["python-fastapi"])
    f = scan_project(tmp_path).facts
    assert "fastapi" in f["frameworks"] and f["packageManagers"] == ["uv"]
    assert f["commands"]["test"] == "pytest" and f["commands"]["lint"] == "ruff check ."


def test_monorepo(tmp_path):
    make(tmp_path, FIXTURES["pnpm-monorepo"])
    f = scan_project(tmp_path).facts
    assert f["monorepo"] is True
    assert [m["path"] for m in f["modules"]] == ["packages/a", "packages/b"]


def test_spring_layered_and_dotnet_ddd(tmp_path):
    make(tmp_path, FIXTURES["java-spring-layered"])
    r = scan_project(tmp_path)
    assert r.architecture["style"]["value"] == "layered" and "spring-boot" in r.facts["frameworks"]
    d = tmp_path / "d"
    make(d, FIXTURES["dotnet-ddd"])
    r2 = scan_project(d)
    assert r2.architecture["ddd"]["value"] == "partial" and r2.facts["commands"]["build"] == "dotnet build"


def test_empty_and_readme_only(tmp_path):
    r = scan_project(tmp_path)
    assert r.facts["languages"] == [{"name": "unknown", "share": 0}] and r.facts["commands"]["test"] is None


def test_ambiguous_architecture_is_a_warning_not_a_choice(tmp_path):
    make(tmp_path, {"models/a.py": "", "views/a.py": "", "controllers/a.py": "", "services/a.py": "", "repositories/a.py": "", "a.py": "x"})
    r = scan_project(tmp_path)
    assert "style" not in r.architecture and any("ambiguous" in w for w in r.warnings)


# ---------- security / constraints ----------
SENT = "SENTINEL_SECRET_123"


def test_secret_files_never_opened_or_leaked(tmp_path, monkeypatch):
    make(tmp_path, {".env": SENT, ".env.local": SENT, "keys/server.pem": SENT, "id_rsa": SENT, "credentials.json": SENT,
                    "secrets.yaml": SENT, ".npmrc": SENT, "app/main.py": "x = 1\n", "config.tfvars": SENT})
    opened: list[str] = []
    real_open = open

    def spy(file, *a, **k):
        opened.append(str(file))
        return real_open(file, *a, **k)

    monkeypatch.setattr("builtins.open", spy)
    r = scan_project(tmp_path)
    assert not any(re.search(r"(\.env|\.pem|id_rsa|credentials|secrets\.|\.npmrc|\.tfvars)", p) for p in opened)
    assert SENT not in json.dumps(r.to_dict())
    assert r.skipped["secret_files"] == 8


def test_secret_sentinel_in_ai_config_not_leaked(tmp_path):
    make(tmp_path, {".claude/settings.json": SENT, ".mcp.json": SENT, "CLAUDE.md": f"# x\nBODY_{SENT}\n", ".env": SENT})
    r = scan_project(tmp_path)
    blob = json.dumps(r.to_dict())
    assert SENT not in blob and r.facts["existingAiConfig"]["claudeMd"]
    assert [i["path"] for i in r.ai_config] == ["CLAUDE.md"]


def test_symlink_outside_root_not_followed(tmp_path):
    outside = tmp_path / "outside"
    make(outside, {"leak.py": "SECRET_OUT = 1\n" * 50})
    proj = tmp_path / "proj"
    make(proj, {"a.py": "x=1\n"})
    (proj / "link").symlink_to(outside, target_is_directory=True)
    (proj / "flink.py").symlink_to(outside / "leak.py")
    r = scan_project(proj)
    assert r.skipped["outside_root"] == 2 and r.facts["stats"]["files"] == 1


@pytest.mark.parametrize("bad", ["missing", "file"])
def test_bad_root(tmp_path, bad):
    target = tmp_path / "nope"
    if bad == "file":
        put(tmp_path, "f.txt", "x")
        target = tmp_path / "f.txt"
    with pytest.raises(ScanError):
        scan_project(target)


def _strings(o):
    if isinstance(o, str):
        yield o
    elif isinstance(o, dict):
        for k, v in o.items():
            yield k
            yield from _strings(v)
    elif isinstance(o, list):
        for v in o:
            yield from _strings(v)


def test_no_absolute_paths_in_result(tmp_path):
    make(tmp_path, FIXTURES["node-nest-clean"])
    r = scan_project(tmp_path).to_dict()
    root = str(tmp_path.resolve())
    for s in _strings(r):
        assert root not in s and not re.match(r"^([/\\]|[A-Za-z]:[/\\])", s), s


def test_no_network(tmp_path, monkeypatch):
    def boom(*a, **k):
        raise AssertionError("network used")

    monkeypatch.setattr(socket, "socket", boom)
    make(tmp_path, FIXTURES["python-fastapi"])
    scan_project(tmp_path)


def test_read_only(tmp_path):
    make(tmp_path, FIXTURES["node-nest-clean"])

    def snap():
        return sorted((str(p.relative_to(tmp_path)), p.stat().st_mtime_ns) for p in tmp_path.rglob("*"))

    before = snap()
    scan_project(tmp_path)
    assert snap() == before


def test_sampling_on_many_files(tmp_path):
    for i in range(300):
        put(tmp_path, f"d{i % 10}/f{i}.py", "x=1\n")
    r = scan_project(tmp_path, ScanOptions(max_files=100))
    assert r.facts["stats"]["sampled"] is True and r.facts["stats"]["files"] == 100


def test_corrupt_manifests_only_warn(tmp_path):
    make(tmp_path, {"package.json": "{not json", "pyproject.toml": "[[[", "a.py": "x=1\n"})
    put(tmp_path, "bin.json", "\x00\x01\x02")
    r = scan_project(tmp_path)
    assert len([w for w in r.warnings if "invalid manifest" in w]) == 2


def test_gitignore_respected(tmp_path):
    make(tmp_path, {".gitignore": "gen/\n*.log\n", "gen/a.py": "x=1\n", "b.py": "y=2\n", "c.log": "z"})
    r = scan_project(tmp_path)
    assert r.facts["stats"]["files"] == 2  # .gitignore + b.py


def test_unicode_and_spaces(tmp_path):
    make(tmp_path, {"mã nguồn/tệp tin.py": "x = 1\n"})
    r = scan_project(tmp_path)
    assert r.facts["languages"][0]["name"] == "python"


# ---------- AI config inventory ----------
def test_ai_config_inventory(tmp_path):
    make(tmp_path, {
        "CLAUDE.md": "# p\n",
        "AGENTS.md": "# a\n",
        ".claude/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews code\ntools: Read, Grep\nskills: [lint-fix]\nmodel: haiku\nweird: 1\n---\nBody mentions deploy-helper.\n",
        ".claude/skills/lint-fix/SKILL.md": "---\ndescription: fix lint\n---\nbody\n",
        ".claude/skills/deploy-helper/SKILL.md": "---\ndescription: deploy\n---\nb\n",
        ".claude/commands/ship.md": "ship it",
        ".claude/rules/r.md": "---\npaths: ['src/**']\n---\nx",
        ".github/copilot-instructions.md": "x",
        ".github/agents/a.agent.md": "---\ndescription: d\n---\nx",
        ".agents/skills/s/SKILL.md": "x",
        ".claude/agents/broken.md": "---\nname: [unclosed\n---\nx",
    })
    r = scan_project(tmp_path)
    by = {i["path"]: i for i in r.ai_config}
    rev = by[".claude/agents/reviewer.md"]
    assert rev["tools"] == ["Grep", "Read"] and rev["unknownKeys"] == ["weird"]
    refs = {(x["name"], x["type"]) for x in rev["references"]}
    assert ("lint-fix", "declared") in refs and ("deploy-helper", "inferred") in refs
    assert ".claude/agents/broken.md" in by and any("invalid frontmatter" in w for w in r.warnings)
    flags = r.facts["existingAiConfig"]
    assert flags["agentsMd"] and flags["agentsSkills"] and flags["copilotAgents"] and flags["claudeSkills"]
    assert "Body mentions" not in json.dumps(r.to_dict())
    from tailorkit.schemas import subschema as ss
    for item in r.ai_config:
        assert validation_errors(ss(SPEC_SCHEMA, "ExistingItem"), item) == []


def test_only_claude_md_counts_as_existing(tmp_path):
    make(tmp_path, {"CLAUDE.md": "x"})
    assert scan_project(tmp_path).facts["existingAiConfig"]["claudeMd"] is True


def test_minified_bundle_is_not_counted_as_source(tmp_path):
    make(tmp_path, {"app/main.py": "x = 1\n", "static/assets/index-3fa9.js": "var a=1;" * 2000})
    assert [lang["name"] for lang in scan_project(tmp_path).facts["languages"]] == ["python"]


def test_sample_project_is_not_a_module(tmp_path):
    make(tmp_path, {
        "pyproject.toml": '[project]\nname="tool"\n', "src/tool/main.py": "x = 1\n",
        "src/tool/sample_project/pyproject.toml": '[project]\nname="demo"\ndependencies=["sqlalchemy"]\n',
        "src/tool/sample_project/app.py": "y = 2\n", "web/package.json": pkg(name="web"), "web/a.ts": "export {}\n",
    })
    facts = scan_project(tmp_path).facts
    assert facts["monorepo"] is False and "sqlalchemy" not in facts["frameworks"]
    assert [m["path"] for m in facts["modules"]] == ["src/tool", "web"]


def test_example_package_without_manifest_is_kept(tmp_path):
    make(tmp_path, {"src/main/java/com/example/shop/A.java": "class A {}\n"})
    assert scan_project(tmp_path).facts["languages"][0]["name"] == "java"

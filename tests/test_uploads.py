"""Uploaded agents, skills and commands are exported word for word, with the files of a skill folder."""
import base64
import io
import zipfile

from test_api_ui import _client, _project
from test_imported import _preview, _setup, _zip

AGENT = "---\nname: pay-checker\ndescription: Checks payment code for mistakes.\ntools: Read\ncolor: red\n---\nMine, word for word.\n"
SKILL = "---\nname: Pay Rules\ndescription: How we change payment code here.\n---\nRun scripts/check.sh\n"
SCRIPT = "#!/bin/sh\necho ok\n"


def _send(client, **files):
    body = [{"path": p, "data": base64.b64encode(t if isinstance(t, bytes) else t.encode()).decode()} for p, t in files.items()]
    res = client.post("/api/upload", json={"files": body})
    assert res.status_code == 200, res.text
    return res.json()


def _upload(item):
    return {k: item[k] for k in ("kind", "name", "form", "text", "files")}


def _zipped(data):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for path, text in data.items():
            z.writestr(path, text)
    return buf.getvalue()


def test_files_folders_and_zips_are_read(tmp_path):
    client = _client()
    pack = _zipped({".claude/agents/pay-checker.md": AGENT, ".claude/skills/pay-rules/SKILL.md": SKILL,
                    ".claude/skills/pay-rules/scripts/check.sh": SCRIPT, "CLAUDE.md": "context", "../evil.md": "x", ".env": "A=1"})
    data = _send(client, **{"pack.zip": pack, "deploy.md": "Deploy it.\n", "logo.png": b"\x89PNG\0"})
    items = {(i["kind"], i["name"]): i for i in data["items"]}
    assert set(items) == {("agent", "pay-checker"), ("skill", "pay-rules"), ("skill", "deploy")}
    assert items[("skill", "pay-rules")]["files"] == [{"path": "scripts/check.sh", "text": SCRIPT}]
    assert not items[("skill", "deploy")]["kindFixed"]
    assert {s.split(":")[0] for s in data["skipped"]} == {"CLAUDE.md", "../evil.md", ".env", "logo.png"}


def test_uploads_are_exported_as_written(tmp_path):
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))}).json()["spec"]
    found = _send(client, **{"a/agents/pay-checker.md": AGENT, "s/pay-rules/SKILL.md": SKILL, "s/pay-rules/scripts/check.sh": SCRIPT})
    spec["uploads"] = [_upload(i) for i in found["items"]]
    data = _preview(client, spec)
    assert not data["blocked"] and not data["ownSetup"]
    # our suggestions stay on next to what was uploaded
    assert "CLAUDE.md" in {f["path"] for f in data["files"]}
    assert any(i["status"] == "active" and i["origin"] == "template" for i in data["plan"]["agents"])
    res = client.post("/api/export", json={"spec": spec})
    with zipfile.ZipFile(io.BytesIO(res.content)) as z:
        assert z.read(".claude/agents/pay-checker.md").decode() == AGENT
        assert z.read(".claude/skills/pay-rules/SKILL.md").decode() == SKILL.replace("Pay Rules", "pay-rules")
        assert z.read(".claude/skills/pay-rules/scripts/check.sh").decode() == SCRIPT
        assert z.getinfo(".claude/skills/pay-rules/scripts/check.sh").external_attr >> 16 == 0o755


def test_an_upload_replaces_the_project_item_and_can_be_linked(tmp_path):
    client, spec = _setup(tmp_path)
    mine = "---\nname: my-agent\ndescription: The uploaded version of my agent.\n---\nNew.\n"
    spec["uploads"] = [{"kind": "agent", "name": "my-agent", "form": "file", "text": mine, "files": []}]
    zipped = _zip(client, spec)
    assert zipped[".claude/_merge/agents/my-agent.md"] == mine
    agent = {"name": "my-agent", "origin": "imported", "status": "active", "edited": True, "description": "x", "whenToUse": "x",
             "uses": ["skill:my-skill"]}
    data = _preview(client, spec, agents=[agent])
    content = {f["path"]: f["content"] for f in data["files"]}[".claude/agents/my-agent.md"]
    assert "skills:\n- my-skill\n" in content


def test_project_files_that_are_left_out_are_listed(tmp_path):
    client, spec = _setup(tmp_path)
    spec["uploads"] = [{"kind": "agent", "name": "pay-checker", "form": "file", "text": AGENT, "files": []}]
    off = {"name": "my-agent", "origin": "imported", "status": "disabled", "description": "x", "whenToUse": "x"}
    spec["plan"] = _preview(client, spec, agents=[off])["plan"]
    readme = _zip(client, spec)[".claude/README-INSTALL.md"]
    assert "## Still in your project" in readme and "- `.claude/agents/my-agent.md`" in readme

"""Templates and settings."""
import io
import zipfile

from test_projects import _add, _project, client  # noqa: F401

from tailorkit.library import flow_templates


def _zip(response):
    assert response.status_code == 200, response.text
    archive = zipfile.ZipFile(io.BytesIO(response.content))
    return {n: archive.read(n).decode("utf-8", "replace") for n in archive.namelist()}


def test_every_built_in_flow_reaches_the_export(client, tmp_path):  # noqa: F811
    project = client.get(f"/api/projects/{_add(client, _project(tmp_path))['id']}").json()
    listed = client.get("/api/templates").json()["builtin"]
    assert [t["id"] for t in listed] == [f["id"] for f in flow_templates()]
    plan = {"agents": [], "skills": [], "commands": [], "orchestrator": {"enabled": False, "reason": "x"}}
    for template in listed:
        for entry in template["items"]:
            plan[entry["kind"]].append(entry["item"])
    plan["agents"][0]["model"] = "haiku"
    spec = {**project["state"]["spec"], "plan": plan}
    preview = client.post("/api/preview", json={"spec": spec}).json()
    assert not [i for i in preview["issues"] if i["level"] == "error"], preview["issues"]
    files = _zip(client.post("/api/export", json={"spec": spec}))
    assert "model: haiku" in files[".claude/agents/change-reviewer.md"]
    assert "review-checklist" in files[".claude/agents/change-reviewer.md"]
    assert "change-reviewer" in files[".claude/skills/review-change/SKILL.md"]
    assert ".claude/skills/security-audit/SKILL.md" in files


def test_saved_templates(client):  # noqa: F811
    item = {"kind": "skills", "item": {"name": "mine", "description": "d", "whenToUse": "w", "body": "text",
                                       "origin": "template", "template": "skill/x", "status": "disabled"}}
    made = client.post("/api/templates", json={"type": "item", "name": "Mine", "items": [item]}).json()
    assert made["items"][0]["item"]["origin"] == "custom" and "template" not in made["items"][0]["item"]
    assert [t["id"] for t in client.get("/api/templates").json()["saved"]] == [made["id"]]
    bad = {"kind": "skills", "item": {"name": "../x", "description": "d", "whenToUse": "w"}}
    assert client.post("/api/templates", json={"type": "item", "name": "Bad", "items": [bad]}).status_code == 422
    assert client.delete(f"/api/templates/{made['id']}").status_code == 200
    assert client.get("/api/templates").json()["saved"] == []


def test_settings_backup_and_cache(client, tmp_path):  # noqa: F811
    _add(client, _project(tmp_path))
    settings = client.get("/api/settings").json()["settings"]
    assert settings["autoSave"] and settings["bench"]["costCap"] == 20
    settings["bench"]["repeats"] = 5
    assert client.put("/api/settings", json=settings).status_code == 200
    assert client.get("/api/settings").json()["settings"]["bench"]["repeats"] == 5
    assert client.put("/api/settings", json={**settings, "editorFontSize": 99}).status_code == 422
    names = _zip(client.post("/api/settings/backup"))
    assert "tailorkit.db" in names and any(n.endswith("draft/state.json") for n in names)
    assert client.post("/api/settings/clear-cache").json() == {"cacheBytes": 0}

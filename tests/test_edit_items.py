"""The user can edit suggested and custom plan items."""
from test_api_ui import _client, _project


def _preview(client, spec, **plan):
    full = {"agents": [], "skills": [], "commands": [], "orchestrator": {"enabled": False, "reason": "x"}, **plan}
    res = client.post("/api/preview", json={"spec": {**spec, "plan": full}})
    assert res.status_code == 200, res.text
    return res.json()


def test_edits_replace_the_suggestion_but_keep_locked_rules(tmp_path):
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))}).json()["spec"]
    edit = {"name": "reviewer", "template": "agent/reviewer", "origin": "template", "status": "active", "edited": True,
            "tools": ["Read", "Edit"], "writeScope": ["app/**"], "body": "My rules for [[ x ]] in {{write_scope}}.\n"}
    command = {"name": "review", "template": "command/review", "origin": "template", "status": "active", "edited": True,
               "whenToUse": "before every merge"}
    data = _preview(client, spec, agents=[edit], commands=[command])
    files = {f["path"]: f for f in data["files"]}
    agent = files[".claude/agents/reviewer.md"]
    assert "My rules for [[ x ]] in `app/**`." in agent["content"]      # literal text, no templating
    assert "tools: Read, Edit" in agent["content"] and "## Invariant rules" in agent["content"]
    assert agent["userOwned"] and not data["blocked"]                    # extra write tool warns, does not block
    assert any(i["code"] == "read-only-has-write" and i["level"] == "warning" for i in data["issues"])
    assert "when_to_use: before every merge" in files[".claude/skills/review/SKILL.md"]["content"]
    assert data["bodies"]["agents:reviewer"].startswith("You review changes in")


def test_custom_item_instructions_can_be_edited(tmp_path):
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))}).json()["spec"]
    item = {"name": "pay-guard", "origin": "custom", "status": "active", "description": "Guards payment code from regressions.",
            "whenToUse": "payment changes", "body": "Check the ledger totals.\n"}
    files = {f["path"]: f for f in _preview(client, spec, skills=[item])["files"]}
    assert files[".claude/skills/pay-guard/SKILL.md"]["content"].endswith("---\nCheck the ledger totals.\n")

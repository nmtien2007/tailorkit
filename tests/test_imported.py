"""Agents, skills and commands already in the project are shown, editable and never overwritten."""
from test_api_ui import _client, _project

OWN = {
    ".claude/agents/my-agent.md": "---\nname: my-agent\ndescription: Checks the payment flow end to end.\ntools: Read, Grep\nskills: [my-skill]\ncolor: red\n---\nMine.\n",
    ".claude/agents/reviewer.md": "---\nname: reviewer\ndescription: My own reviewer, stricter than usual.\n---\nMy review rules.\n",
    ".claude/skills/my-skill/SKILL.md": "---\nname: my-skill\ndescription: How we write ledger code here.\n---\nUse cents.\n",
    ".claude/commands/my-cmd.md": "Ask my-agent to check, then fix.\n",
}


def _setup(tmp_path):
    root = _project(tmp_path)
    for rel, text in OWN.items():
        (root / rel).parent.mkdir(parents=True, exist_ok=True)
        (root / rel).write_text(text)
    client = _client()
    return client, client.post("/api/scan", json={"path": str(root)}).json()["spec"]


def _preview(client, spec, **plan):
    if plan:
        full = {"agents": [], "skills": [], "commands": [], "orchestrator": {"enabled": False, "reason": "x"}, **plan}
        spec = {**spec, "plan": full}
    res = client.post("/api/preview", json={"spec": spec})
    assert res.status_code == 200, res.text
    return res.json()


def _zip(client, spec):
    import io
    import zipfile
    res = client.post("/api/export", json={"spec": spec})
    assert res.status_code == 200, res.text
    with zipfile.ZipFile(io.BytesIO(res.content)) as z:
        return {n: z.read(n).decode() for n in z.namelist()}


def test_own_items_are_planned_and_not_shipped(tmp_path):
    client, spec = _setup(tmp_path)
    data = _preview(client, spec)
    origins = {(k, i["name"]): i["origin"] for k in ("agents", "skills", "commands") for i in data["plan"][k]}
    for key in (("agents", "my-agent"), ("agents", "reviewer"), ("skills", "my-skill"), ("commands", "my-cmd")):
        assert origins[key] == "imported"
    files = {f["path"]: f for f in data["files"]}
    for path, text in OWN.items():
        assert files[path]["content"] == text and not files[path]["shipped"]
    assert not data["blocked"]
    zipped = _zip(client, spec)
    assert not set(OWN) & set(zipped)
    # nothing of ours is added unless asked for
    assert set(files) == set(OWN) and data["conflicts"] == [] and data["ownSetup"]
    assert all(i["status"] == "disabled" for k in ("agents", "skills", "commands") for i in data["plan"][k] if i["origin"] == "template")
    assert set(zipped) == {".claude/README-INSTALL.md", ".claude/tailorkit/manifest.json"}


def test_a_suggestion_can_be_switched_on(tmp_path):
    client, spec = _setup(tmp_path)
    wiki = {"name": "wiki", "template": "agent/wiki", "origin": "template", "status": "active"}
    paths = {f["path"] for f in _preview(client, spec, agents=[wiki])["files"]}
    assert {".claude/agents/wiki.md", "docs/ai/wiki/decisions.md"} <= paths and "CLAUDE.md" not in paths


def test_edited_own_item_goes_to_merge(tmp_path):
    client, spec = _setup(tmp_path)
    item = {"name": "my-agent", "origin": "imported", "status": "active", "edited": True,
            "description": "Checks payments.", "whenToUse": "Checks payments.", "body": "New rules.\n"}
    data = _preview(client, spec, agents=[item])
    content = {f["path"]: f for f in data["files"]}[".claude/agents/my-agent.md"]["content"]
    assert "description: Checks payments." in content and "color: red" in content and content.endswith("---\nNew rules.\n")
    zipped = _zip(client, {**spec, "plan": data["plan"]})
    assert zipped[".claude/_merge/agents/my-agent.md"] == content and ".claude/agents/my-agent.md" not in zipped


def test_disabled_own_item_leaves_the_simulation(tmp_path):
    client, spec = _setup(tmp_path)
    item = {"name": "my-cmd", "origin": "imported", "status": "disabled", "description": "x", "whenToUse": "x"}
    data = _preview(client, spec, commands=[item])
    assert ".claude/commands/my-cmd.md" not in {f["path"] for f in data["files"]}


def test_codebase_map_instructions_are_added_to_their_context_file(tmp_path):
    client, spec = _setup(tmp_path)
    mine = "# Ledger service\nKeep amounts in cents. See .claude/agents/.\n"
    root = spec["project"]["path"]
    with open(f"{root}/CLAUDE.md", "w") as fh:
        fh.write(mine)
    spec = client.post("/api/scan", json={"path": root}).json()["spec"]
    spec["options"]["codebaseMap"] = "builtin"
    zipped = _zip(client, spec)
    merged = zipped[".claude/_merge/CLAUDE.md"]
    assert merged.startswith(mine) and "code_graph/codebase-map.md" in merged and "CLAUDE.md" not in zipped
    assert "Copy `.claude/_merge/CLAUDE.md` over your `CLAUDE.md`" in zipped[".claude/README-INSTALL.md"]

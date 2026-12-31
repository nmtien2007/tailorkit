"""The flow the user draws (`uses`) is written into the exported files."""
from test_api_ui import _client, _project
from test_imported import OWN, _preview, _setup, _zip

from tailorkit import flow

SKILL = {"name": "pay-rules", "origin": "custom", "status": "active", "description": "How we change payment code here.",
         "whenToUse": "payment changes"}
CHECKER = {"name": "pay-checker", "origin": "custom", "status": "active", "description": "Checks payment code for mistakes.",
           "whenToUse": "payment changes", "tools": ["Read"]}


def _files(data):
    return {f["path"]: f["content"] for f in data["files"]}


def test_links_are_written_into_new_items(tmp_path):
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))}).json()["spec"]
    lead = {**CHECKER, "name": "pay-lead", "description": "Leads payment work from start to end.",
            "uses": ["skill:pay-rules", "agent:pay-checker"]}
    ship = {**SKILL, "name": "ship", "description": "Ships a payment change.", "uses": ["agent:pay-lead", "skill:pay-rules"]}
    data = _preview(client, spec, agents=[lead, CHECKER], skills=[SKILL], commands=[ship])
    files = _files(data)
    agent = files[".claude/agents/pay-lead.md"]
    assert "skills:\n- pay-rules\n" in agent and "tools: Read, Agent\n" in agent
    assert "1. Use the `pay-checker` agent." in agent and "Follow the `pay-rules`" not in agent
    command = files[".claude/skills/ship/SKILL.md"]
    assert "1. Use the `pay-lead` agent.\n2. Follow the `pay-rules` skill." in command
    assert not [i for i in data["issues"] if i["code"].startswith("flow-")]


def test_links_to_a_suggested_agent_replace_its_preloaded_skills(tmp_path):
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))}).json()["spec"]
    reviewer = {"name": "reviewer", "template": "agent/reviewer", "origin": "template", "status": "active", "edited": True,
                "uses": ["skill:pay-rules"]}
    files = _files(_preview(client, spec, agents=[reviewer], skills=[SKILL]))
    assert "skills:\n- pay-rules\n" in files[".claude/agents/reviewer.md"]


def test_own_files_change_only_where_links_changed(tmp_path):
    client, spec = _setup(tmp_path)
    own = {"origin": "imported", "status": "active", "edited": True}
    text = {"description": "Checks the payment flow end to end.", "whenToUse": "Checks the payment flow end to end.",
            "tools": ["Read", "Grep"]}
    command = {**own, "name": "my-cmd", "description": "Ask my-agent to check, then fix.",
               "whenToUse": "Ask my-agent to check, then fix.", "uses": ["agent:my-agent"]}

    # the agent already preloads this skill: its file stays byte for byte
    same = {**own, "name": "my-agent", **text, "uses": ["skill:my-skill"]}
    data = _preview(client, spec, agents=[same], commands=[command])
    files = _files(data)
    assert files[".claude/agents/my-agent.md"] == OWN[".claude/agents/my-agent.md"]
    assert files[".claude/commands/my-cmd.md"].startswith(OWN[".claude/commands/my-cmd.md"].rstrip())
    assert "1. Use the `my-agent` agent." in files[".claude/commands/my-cmd.md"]
    zipped = _zip(client, {**spec, "plan": data["plan"]})
    assert ".claude/_merge/commands/my-cmd.md" in zipped and ".claude/_merge/agents/my-agent.md" not in zipped

    # removing the link removes the skill, and nothing else
    agent = _files(_preview(client, spec, agents=[{**same, "uses": []}]))[".claude/agents/my-agent.md"]
    assert "skills" not in agent and "color: red" in agent and agent.endswith("---\nMine.\n")


def test_removing_every_link_overrides_the_agents_named_in_the_text(tmp_path):
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))}).json()["spec"]
    review = {"name": "review", "template": "command/review", "origin": "template", "status": "active", "edited": True, "uses": []}
    for targets, path in ((["claude-code"], ".claude/skills/review/SKILL.md"), (["hermes"], ".agents/skills/review/SKILL.md")):
        data = _preview(client, {**spec, "targets": targets}, commands=[review])
        content = _files(data)[path]
        assert "`reviewer`" in content and "Call no other agent" in content
        assert not data["blocked"]
    # nothing is added where the text names no agent
    quiet = {**CHECKER, "body": "Only mine.\n", "uses": []}
    assert flow.FLOW_START not in _files(_preview(client, spec, agents=[quiet]))[".claude/agents/pay-checker.md"]


def test_a_link_to_a_missing_item_is_reported_and_left_out(tmp_path):
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))}).json()["spec"]
    data = _preview(client, spec, agents=[{**CHECKER, "uses": ["skill:gone", "agent:pay-checker"]}])
    assert "gone" not in _files(data)[".claude/agents/pay-checker.md"]
    assert [i["code"] for i in data["issues"]].count("flow-broken-link") == 2
    assert data["plan"]["agents"][[a["name"] for a in data["plan"]["agents"]].index("pay-checker")]["uses"]


def test_agents_calling_each_other_are_reported(tmp_path):
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))}).json()["spec"]
    a = {**CHECKER, "uses": ["agent:pay-lead"]}
    b = {**CHECKER, "name": "pay-lead", "description": "Leads payment work from start to end.", "uses": ["agent:pay-checker"]}
    assert "flow-cycle" in {i["code"] for i in _preview(client, spec, agents=[a, b])["issues"]}


def test_the_flow_block_is_replaced_not_repeated():
    once = flow.apply("Body.\n", ["agent:a"])
    assert flow.apply(once, ["agent:a"]) == once
    assert flow.apply(once, ["agent:b"]).count(flow.FLOW_START) == 1
    assert flow.apply(once, []) == "Body.\n"
    assert flow.apply("Body.", []) == "Body."


def test_the_standard_rules_of_a_custom_agent_can_be_switched_off(tmp_path):
    client = _client()
    spec = client.post("/api/scan", json={"path": str(_project(tmp_path))}).json()["spec"]
    on = _files(_preview(client, spec, agents=[CHECKER]))[".claude/agents/pay-checker.md"]
    assert "## Invariant rules" in on
    for targets in (["claude-code"], ["hermes"]):
        data = _preview(client, {**spec, "targets": targets}, agents=[{**CHECKER, "coreRules": False, "body": "Only mine.\n"}])
        path = ".claude/agents/pay-checker.md" if targets == ["claude-code"] else ".agents/skills/pay-checker/SKILL.md"
        content = _files(data)[path]
        assert "Only mine." in content and "## Invariant rules" not in content and "core/report-format" not in content
        assert not data["blocked"]

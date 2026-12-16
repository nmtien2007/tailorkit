"""Tests for the Tailorkit intermediate schemas.

Run: python -m unittest discover -s tests -v   (requires: pip install jsonschema)
"""
import copy
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parent.parent


def load(rel):
    return json.loads((ROOT / rel).read_text(encoding="utf-8"))


SPEC_SCHEMA = load("src/tailorkit/schemas/toolkit-spec.schema.json")
MANIFEST_SCHEMA = load("src/tailorkit/schemas/manifest.schema.json")
SPEC = load("examples/shop-api.spec.json")
MANIFEST = load("examples/shop-api.manifest.json")


def errors(schema, doc):
    v = Draft202012Validator(schema, format_checker=FormatChecker())
    return [e.message for e in v.iter_errors(doc)]


def mutated(base, fn):
    doc = copy.deepcopy(base)
    fn(doc)
    return doc


class SchemasAreValid(unittest.TestCase):
    def test_schemas_are_valid_json_schema(self):
        Draft202012Validator.check_schema(SPEC_SCHEMA)
        Draft202012Validator.check_schema(MANIFEST_SCHEMA)


class ValidExamples(unittest.TestCase):
    def test_spec_example(self):
        self.assertEqual(errors(SPEC_SCHEMA, SPEC), [])

    def test_manifest_example(self):
        self.assertEqual(errors(MANIFEST_SCHEMA, MANIFEST), [])


def _agent(doc, name):
    return next(a for a in doc["plan"]["agents"] if a["name"] == name)


SPEC_BAD = {
    "missing targets": lambda d: d.pop("targets"),
    "empty targets": lambda d: d.__setitem__("targets", []),
    "unknown target": lambda d: d.__setitem__("targets", ["cursor"]),
    "unknown root key": lambda d: d.__setitem__("extra", 1),
    "detected value without confidence": lambda d: d["architecture"]["style"].pop("confidence"),
    "style outside enum": lambda d: d["architecture"]["style"].__setitem__("value", "spaghetti"),
    "confidence above 1": lambda d: d["architecture"]["style"].__setitem__("confidence", 1.5),
    "agent name with ':'": lambda d: _agent(d, "reviewer").__setitem__("name", "plug:reviewer"),
    "agent name starting with '-'": lambda d: _agent(d, "reviewer").__setitem__("name", "-reviewer"),
    "agent name uppercase": lambda d: _agent(d, "reviewer").__setitem__("name", "Reviewer"),
    "template item without template id": lambda d: _agent(d, "reviewer").pop("template"),
    "custom item without whenToUse": lambda d: _agent(d, "payment-guard").pop("whenToUse"),
    "forbiddenPaths with '..'": lambda d: d["architecture"]["forbiddenPaths"].append("../secret/**"),
    "forbiddenPaths absolute": lambda d: d["architecture"]["forbiddenPaths"].append("/etc/passwd"),
    "module path with drive letter": lambda d: d["project"]["facts"]["modules"][0].__setitem__("path", "C:/x"),
    "writeScope escaping the project": lambda d: _agent(d, "wiki").__setitem__("writeScope", ["../../x"]),
    "bad decision id": lambda d: d["wiki"]["decisions"][0].__setitem__("id", "X1"),
    "bad decision status": lambda d: d["wiki"]["decisions"][0].__setitem__("status", "maybe"),
    "bad date format": lambda d: d["wiki"]["decisions"][0].__setitem__("date", "24/11/2026"),
    "bad answers key": lambda d: d["answers"].__setitem__("Bad Key", {"value": 1, "source": "user"}),
    "team size 0": lambda d: d["team"].__setitem__("size", 0),
    "plan without orchestrator": lambda d: d["plan"].pop("orchestrator"),
}

MANIFEST_BAD = {
    "absolute path": lambda d: d["files"][0].__setitem__("path", "C:/code/shop-api/CLAUDE.md"),
    "path with '..'": lambda d: d["files"][0].__setitem__("path", "../CLAUDE.md"),
    "path starting with '/'": lambda d: d["files"][0].__setitem__("path", "/CLAUDE.md"),
    "bad sha256": lambda d: d["files"][0].__setitem__("sha256", "abc"),
    "custom item without userOwned": lambda d: d["files"][2].pop("userOwned"),
    "wiki file without userOwned": lambda d: d["files"][4].pop("userOwned"),
    "template id without version": lambda d: d["files"][1].__setitem__("templates", ["agent/reviewer"]),
    "malformed roster entry": lambda d: d["roster"].append("reviewer"),
    "unknown file key": lambda d: d["files"][0].__setitem__("absoluteProjectPath", "C:/code"),
    "missing templateLibraryVersion": lambda d: d.pop("templateLibraryVersion"),
}


class InvalidDocs(unittest.TestCase):
    def test_spec_rejects(self):
        for label, fn in SPEC_BAD.items():
            with self.subTest(label):
                self.assertNotEqual(errors(SPEC_SCHEMA, mutated(SPEC, fn)), [], f"must reject: {label}")

    def test_manifest_rejects(self):
        for label, fn in MANIFEST_BAD.items():
            with self.subTest(label):
                self.assertNotEqual(errors(MANIFEST_SCHEMA, mutated(MANIFEST, fn)), [], f"must reject: {label}")


class ValidVariants(unittest.TestCase):
    def test_minimal_spec(self):
        doc = {
            "schemaVersion": "0.1",
            "project": {"path": "D:/p", "facts": {"languages": [{"name": "python", "share": 1}]}},
            "team": {"size": 1},
            "targets": ["claude-code", "copilot"],
            "options": {},
        }
        self.assertEqual(errors(SPEC_SCHEMA, doc), [])

    def test_hermes_target_is_accepted(self):
        spec = mutated(SPEC, lambda d: d.__setitem__("targets", ["hermes"]))
        self.assertEqual(errors(SPEC_SCHEMA, spec), [])

        def use_hermes(d):
            d["targets"] = ["hermes"]
            d["files"][0]["target"] = "hermes"

        self.assertEqual(errors(MANIFEST_SCHEMA, mutated(MANIFEST, use_hermes)), [])

    def test_existing_toolkit_inventory(self):
        item = {
            "kind": "agent",
            "name": "Code Reviewer",
            "path": ".claude/agents/reviewer.md",
            "target": "claude-code",
            "references": [{"name": "query-graph", "type": "inferred"}],
            "unknownKeys": ["model"],
        }

        def add(d, **changes):
            d["existingToolkit"] = [{**item, **changes}]
            d["project"]["facts"]["existingAiConfig"] = {"agentsMd": True, "agentsSkills": True, "hermesSkills": False}

        self.assertEqual(errors(SPEC_SCHEMA, mutated(SPEC, add)), [])
        for label, changes in {
            "absolute path": {"path": "C:/x/reviewer.md"},
            "file body": {"body": "secret"},
            "unknown reference type": {"references": [{"name": "a", "type": "guess"}]},
        }.items():
            with self.subTest(label):
                self.assertNotEqual(errors(SPEC_SCHEMA, mutated(SPEC, lambda d, changes=changes: add(d, **changes))), [])

    def test_glob_with_wildcards_and_dots(self):
        doc = mutated(
            SPEC,
            lambda d: d["architecture"]["forbiddenPaths"].extend(["**/*.generated.ts", ".github/**", "src/a..b/**"]),
        )
        self.assertEqual(errors(SPEC_SCHEMA, doc), [])

    def test_user_source_needs_no_confidence(self):
        doc = mutated(SPEC, lambda d: d["architecture"]["ddd"].pop("confidence", None))
        self.assertEqual(errors(SPEC_SCHEMA, doc), [])


if __name__ == "__main__":
    unittest.main()

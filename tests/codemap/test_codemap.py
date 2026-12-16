from __future__ import annotations

from tailorkit.codemap import SUPPORTED_LANGUAGES, build_map, extract_file, render_markdown
from tailorkit.codemap.builder import default_cache_dir  # noqa: F401
from tailorkit.codemap.render import estimate_tokens
from tailorkit.security import find_secrets

from tests.scanner.helpers import make

PY = {
    "app/main.py": "from app.service import run\nfrom app.util import helper\nimport os\n\ndef main():\n    run()\n",
    "app/service.py": "from app.util import helper\nfrom app import repo\n\nclass Service:\n    def go(self, x, token='sk_live_abcdefghijklmnop1234'):\n        pass\n\ndef run(a, b=5):\n    pass\n",
    "app/util.py": "def helper(): pass\n",
    "app/repo.py": "from app.service import Service\n",
    "app/__init__.py": "",
    "tests/test_service.py": "from app.service import run\n",
    ".env": "API_KEY=sk_live_abcdefghijklmnop1234\n",
    "secrets.py": "KEY = 'AKIAIOSFODNN7EXAMPLE'\ndef leak(): pass\n",
}


def test_extracts_defs_and_imports_all_languages():
    cases = {
        "a.py": b"import os\nclass A:\n    def f(self): pass\n",
        "a.ts": b"import x from './x'\nexport class A { m(a: number) {} }\n",
        "a.tsx": b"export function C() { return <div/> }\n",
        "a.js": b"const z = require('./z')\nclass B {}\n",
        "A.java": b"package a;\nimport a.b.C;\nclass A { void m() {} }\n",
        "a.go": b'package x\nimport "a/b"\nfunc F() {}\n',
        "a.cs": b"using Shop.Domain;\nnamespace Shop.App { class A { void M() {} } }\n",
    }
    for path, src in cases.items():
        fs = extract_file(path, src)
        assert fs is not None and fs.defs, path
    assert set(SUPPORTED_LANGUAGES) == {"python", "javascript", "typescript", "java", "go", "csharp"}


def test_signatures_never_contain_default_values():
    fs = extract_file("a.py", b"def f(a, token='sk_live_abcdefghijklmnop1234', n=3): pass\n")
    sig = fs.defs[0].signature
    assert "sk_live" not in sig and "3" not in sig and sig == "f(a, token, n)"


def test_graph_hotspots_entry_points_and_cycles(tmp_path):
    root = make(tmp_path, PY)
    cm = build_map(root)
    assert ("app/main.py", "app/service.py") in cm.graph.edges
    assert cm.hotspots[0][0] in {"app/service.py", "app/util.py"}
    assert "app/main.py" in cm.entry_points
    assert ["app/repo.py", "app/service.py"] in cm.cycles  # service <-> repo
    assert "tests/test_service.py" in cm.files and "tests/test_service.py" not in {h for h, _ in cm.hotspots}


def test_secret_files_never_read_or_mapped(tmp_path):
    root = make(tmp_path, PY)
    cm = build_map(root)
    assert ".env" not in cm.files
    md, _ = render_markdown(cm)
    assert "sk_live" not in md and "AKIA" not in md and not find_secrets(md)


def test_markdown_respects_budget_and_is_deterministic(tmp_path):
    files = {f"pkg/m{i}.py": "".join(f"from pkg.m{j} import f{j}\n" for j in range(i)) + f"def f{i}(a, b): pass\n" for i in range(60)}
    root = make(tmp_path, files)
    a, _ = render_markdown(build_map(root), 600, generated="2026-01-01")
    b, _ = render_markdown(build_map(root), 600, generated="2026-01-01")
    assert a == b and estimate_tokens(a) <= 600


def test_js_relative_resolution_and_external_imports(tmp_path):
    root = make(tmp_path, {
        "src/a.ts": "import { b } from './b'\nimport x from 'react'\nimport { c } from './lib'\n",
        "src/b.ts": "export const b = 1\n",
        "src/lib/index.ts": "export const c = 1\n",
    })
    cm = build_map(root)
    assert set(cm.graph.successors("src/a.ts")) == {"src/b.ts", "src/lib/index.ts"}
    assert cm.external_imports == 1


def test_java_go_csharp_resolution(tmp_path):
    root = make(tmp_path, {
        "src/main/java/a/b/Order.java": "package a.b;\nimport a.c.Repo;\nclass Order {}\n",
        "src/main/java/a/c/Repo.java": "package a.c;\nclass Repo {}\n",
        "go.mod": "module shop\n",
        "cmd/main.go": 'package main\nimport "shop/internal/d"\nfunc main() {}\n',
        "internal/d/d.go": "package d\nfunc D() {}\n",
        "Domain/Order.cs": "namespace Shop.Domain { class Order {} }\n",
        "App/Svc.cs": "using Shop.Domain;\nnamespace Shop.App { class Svc {} }\n",
    })
    g = build_map(root).graph
    assert g.has_edge("src/main/java/a/b/Order.java", "src/main/java/a/c/Repo.java")
    assert g.has_edge("cmd/main.go", "internal/d/d.go")
    assert g.has_edge("App/Svc.cs", "Domain/Order.cs")


def test_cache_lives_outside_project(tmp_path):
    proj, cache = tmp_path / "p", tmp_path / "cache"
    make(proj, {"a.py": "def f(): pass\n"})
    build_map(proj, cache_dir=cache)
    assert list(cache.glob("*.json")) and not list(proj.glob("*.json"))
    assert build_map(proj, cache_dir=cache).files["a.py"].defs[0].name == "f"

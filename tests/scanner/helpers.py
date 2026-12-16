from __future__ import annotations

import json
from pathlib import Path


def put(root: Path, rel: str, content: str = "") -> None:
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content, encoding="utf-8")


def make(root: Path, files: dict[str, str]) -> Path:
    for rel, content in files.items():
        put(root, rel, content)
    return root


def pkg(**kw) -> str:
    return json.dumps(kw)


FIXTURES = {
    "node-nest-clean": {
        "package.json": pkg(name="shop", scripts={"build": "nest build", "test": "jest", "lint": "eslint .", "start": "nest start"},
                            dependencies={"@nestjs/core": "10", "typeorm": "0.3"}, devDependencies={"jest": "29"}),
        "package-lock.json": "{}",
        "src/domain/order.ts": "export class Order {}\n",
        "src/application/create-order.ts": "export const x = 1\n",
        "src/infrastructure/repo.ts": "export const y = 2\n",
        "src/presentation/ctrl.ts": "export const z = 3\n",
        "src/migrations/001.ts": "x\n",
        ".github/workflows/ci.yml": "on: push\n",
        "test/order.spec.ts": "it('x', () => {})\n",
    },
    "python-fastapi": {
        "pyproject.toml": '[project]\nname="api"\ndependencies=["fastapi>=0.1","sqlalchemy"]\n[project.optional-dependencies]\ndev=["pytest","ruff"]\n',
        "uv.lock": "",
        "app/main.py": "print(1)\n",
        "tests/test_main.py": "def test_x(): pass\n",
    },
    "pnpm-monorepo": {
        "package.json": pkg(name="root"),
        "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n",
        "pnpm-lock.yaml": "",
        "packages/a/package.json": pkg(name="a", dependencies={"react": "18"}),
        "packages/a/src/i.ts": "export {}\n",
        "packages/b/package.json": pkg(name="b"),
        "packages/b/src/i.ts": "export {}\n",
    },
    "java-spring-layered": {
        "pom.xml": "<project><artifactId>spring-boot-starter-web</artifactId></project>",
        "src/main/java/com/x/controllers/A.java": "class A {}\n",
        "src/main/java/com/x/services/S.java": "class S {}\n",
        "src/main/java/com/x/repositories/R.java": "class R {}\n",
        "src/main/java/com/x/models/M.java": "class M {}\n",
    },
    "dotnet-ddd": {
        "Shop.sln": "",
        "src/Shop.Api/Shop.Api.csproj": '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
        "src/Shop.Domain/Aggregates/Order.cs": "class Order {}\n",
        "src/Shop.Domain/ValueObjects/Money.cs": "class Money {}\n",
        "src/Shop.Domain/DomainEvents/E.cs": "class E {}\n",
        "src/Shop.Domain/Entities/X.cs": "class X {}\n",
    },
    "only-readme": {"README.md": "# hi\n"},
    "empty-dir": {},
}

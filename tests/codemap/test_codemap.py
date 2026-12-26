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


MICRO = {
    "docker-compose.yml": "services:\n  orders:\n    build: ./services/orders\n  billing:\n    build:\n      context: ./services/billing\n  db:\n    image: postgres\n",
    "services/orders/app/main.py": "from app.models import Order\n",
    "services/orders/app/models.py": "class Order: pass\n",
    "services/billing/app/main.py": "from app.models import Invoice\n",
    "services/billing/app/models.py": "class Invoice: pass\n",
    "libs/common/common/util.py": "def helper(): pass\n",
    "services/billing/app/use.py": "from common.util import helper\n",
}


def test_services_detected_and_imports_stay_in_service(tmp_path):
    cm = build_map(make(tmp_path, MICRO))
    assert {s["name"]: s["root"] for s in cm.services} == {"orders": "services/orders", "billing": "services/billing"}
    assert ("services/orders/app/main.py", "services/orders/app/models.py") in cm.graph.edges
    assert ("services/billing/app/main.py", "services/billing/app/models.py") in cm.graph.edges
    assert ("services/orders/app/main.py", "services/billing/app/models.py") not in cm.graph.edges
    assert ("services/billing/app/use.py", "libs/common/common/util.py") in cm.graph.edges  # shared code stays importable
    assert "## Services" in render_markdown(cm)[0]


def test_single_app_with_root_dockerfile_has_no_services(tmp_path):
    cm = build_map(make(tmp_path, {**PY, "Dockerfile": "FROM python\n"}))
    assert cm.services == []


MQ = {
    "docker-compose.yml": "services:\n  orders:\n    build: ./orders\n  billing:\n    build: ./billing\n  gateway:\n    build: ./gateway\n",
    "orders/app/topics.py": "ORDER_CREATED = 'order.created'\n",
    "orders/app/pub.py": "from kafka import KafkaProducer\nfrom app.topics import ORDER_CREATED\n\ndef go(p):\n    p.send(ORDER_CREATED, b'x')\n    p.send(f'dyn.{go}', b'y')\n",
    "billing/src/consumer.ts": "import { Kafka } from 'kafkajs'\nconst c = new Kafka({}).consumer({})\nawait c.subscribe({ topic: 'order.created' })\nawait producer.send({ topic: 'invoice.paid', messages: [{ value: 'secret phrase' }] })\n",
    "gateway/src/main/java/Hook.java": "import org.springframework.amqp.rabbit.annotation.RabbitListener;\nclass Hook {\n  @RabbitListener(queues = \"invoice.paid\")\n  void on() {}\n  void x(Object o) { log.send(\"not a topic\"); }\n}\n",
    "gateway/other.py": "import socket\ndef f(s):\n    s.send('order.created')\n",
}


def test_message_queue_flows_across_services(tmp_path):
    cm = build_map(make(tmp_path, MQ))
    chans = {c["topic"]: c for c in cm.channels}
    assert chans["order.created"]["producers"] == ["orders"] and chans["order.created"]["consumers"] == ["billing"]
    assert chans["invoice.paid"]["producers"] == ["billing"] and chans["invoice.paid"]["consumers"] == ["gateway"]
    assert ("orders", "billing", "order.created") in cm.message_flows
    assert ("billing", "gateway", "invoice.paid") in cm.message_flows
    assert cm.unresolved_messages == 1  # the f-string topic is never guessed
    md, _ = render_markdown(cm)
    assert "## Messaging" in md and "secret phrase" not in md and "not a topic" not in md
    assert "gateway" not in chans["order.created"]["producers"]  # no broker import -> .send() ignored


def test_topic_wildcard_matches_consumer_pattern(tmp_path):
    files = {
        "docker-compose.yml": "services:\n  a:\n    build: ./a\n  b:\n    build: ./b\n",
        "a/p.py": "import nats\nasync def f(nc):\n    await nc.publish('orders.eu.created', b'')\n",
        "b/c.py": "import nats\nasync def f(nc):\n    await nc.subscribe('orders.*.created')\n",
    }
    cm = build_map(make(tmp_path, files))
    assert ("a", "b", "orders.*.created") in cm.message_flows


def test_realistic_shop_four_stacks(tmp_path):
    from tests.codemap.micro_sample import SHOP
    cm = build_map(make(tmp_path, SHOP))
    assert {s["name"] for s in cm.services} == {"orders", "notifications", "billing", "shipping"}
    flows = set(cm.message_flows)
    assert {("orders", "billing", "order.created"), ("orders", "notifications", "order.created"),  # const via import, ${placeholder} via yml
            ("billing", "orders", "payment.completed"), ("billing", "shipping", "payment.completed"),
            ("notifications", "shipping", "mail.outgoing")} <= flows
    chans = {c["topic"]: c for c in cm.channels}
    assert chans["shipment.created"]["consumers"] == []  # one-sided topics are reported, not dropped
    assert cm.unresolved_messages == 1  # System.getenv("AUDIT_TOPIC") has no setting


def test_env_and_placeholder_defaults_resolve_from_settings(tmp_path):
    files = {
        "docker-compose.yml": "services:\n  a:\n    build: ./a\n    environment:\n      ORDER_TOPIC: orders.v2\n      DB_PASSWORD: hunter2\n  b:\n    build: ./b\n    environment:\n      - ORDER_TOPIC=orders.v2\n",
        "a/p.py": "import os\nfrom kafka import KafkaProducer\ndef f(p):\n    p.send(os.environ['ORDER_TOPIC'], b'')\n    p.send(os.getenv('DB_PASSWORD'), b'')\n",
        "b/Dockerfile": "FROM x\n",
        "b/c.ts": "import { Kafka } from 'kafkajs'\nawait consumer.subscribe({ topic: process.env.ORDER_TOPIC })\n",
        "b/L.java": "import org.springframework.kafka.annotation.KafkaListener;\nclass L {\n @KafkaListener(topics = \"${missing.key:fallback.topic}\")\n void on() {}\n}\n",
        "a/.env.example": "ORDER_TOPIC=never.read\n",
    }
    cm = build_map(make(tmp_path, files))
    topics = {c["topic"] for c in cm.channels}
    assert "orders.v2" in topics and "fallback.topic" in topics and "never.read" not in topics
    assert "hunter2" not in render_markdown(cm)[0] and "DB_PASSWORD" not in render_markdown(cm)[0]
    assert ("a", "b", "orders.v2") in cm.message_flows


def test_sqs_redis_servicebus_celery_bullmq(tmp_path):
    files = {
        "docker-compose.yml": "".join(f"  {n}:\n    build: ./{n}\n" for n in "abcde").join(["services:\n", ""]),
        "a/p.py": "import boto3\nsqs = boto3.client('sqs')\ndef f():\n    sqs.send_message(QueueUrl='https://sqs.eu-west-1.amazonaws.com/123/orders', MessageBody='x')\n"
                  "    boto3.client('s3').put_object(Bucket='not-a-queue')\n"
                  "import redis\nr = redis.Redis()\ndef g():\n    r.publish('alerts', 'x')\n    r.xadd('clicks', {'a': 1})\n",
        "b/c.ts": "import { SQSClient, ReceiveMessageCommand } from '@aws-sdk/client-sqs'\nnew ReceiveMessageCommand({ QueueUrl: 'arn:aws:sqs:eu:123:orders' })\n"
                  "import IORedis from 'ioredis'\nsub.subscribe('alerts')\n"
                  "import { Worker } from 'bullmq'\nnew Worker('emails', async () => {})\n",
        "c/q.ts": "import { Queue } from 'bullmq'\nconst q = new Queue('emails')\n",
        "d/t.py": "from celery import Celery\napp = Celery()\n@app.task(name='reports.build')\ndef build(): pass\n",
        "e/s.py": "from celery import Celery\napp = Celery()\napp.send_task('reports.build')\n"
                  "from azure.servicebus import ServiceBusClient\ndef f(c):\n    c.get_queue_sender(queue_name='invoices')\n",
    }
    cm = build_map(make(tmp_path, files))
    flows = set(cm.message_flows)
    assert {("a", "b", "orders"), ("a", "b", "alerts"), ("c", "b", "emails"), ("e", "d", "reports.build")} <= flows
    topics = {c["topic"] for c in cm.channels}
    assert "not-a-queue" not in topics and "invoices" in topics


def test_http_calls_between_services(tmp_path):
    files = {
        "docker-compose.yml": "services:\n  web:\n    build: ./web\n  orders:\n    build: ./orders\n",
        "web/app.py": "import requests\nr = requests.get('http://orders:8080/api/items?token=abc')\nrequests.get('https://example.com/x')\nrequests.get('http://localhost:3000')\n",
        "web/c.ts": "fetch(`http://orders/x`)\nfetch(\"http://web:1/self\")\n",
        "orders/main.go": "package main\nvar u = \"http://web:80/cb\"\n",
    }
    cm = build_map(make(tmp_path, files))
    assert cm.http_flows == [("orders", "web", 1), ("web", "orders", 2)]
    md = render_markdown(cm)[0]
    assert "## HTTP calls" in md and "token=abc" not in md and "example.com" not in md


def test_map_payload_has_service_links(tmp_path):
    from tailorkit.api import _map_payload
    files = {
        "docker-compose.yml": "services:\n  a:\n    build: ./a\n  b:\n    build: ./b\n",
        "a/p.py": "import nats\nasync def f(nc):\n    await nc.publish('x.y', b'')\nu = 'http://b:80/z'\n",
        "b/c.py": "import nats\nasync def f(nc):\n    await nc.subscribe('x.y')\n",
    }
    payload = _map_payload(build_map(make(tmp_path, files)))
    assert {s["name"] for s in payload["services"]} == {"a", "b"}
    assert {"from": "a", "to": "b", "kind": "message", "count": 1, "labels": ["x.y"]} in payload["serviceLinks"]
    assert {"from": "a", "to": "b", "kind": "http", "count": 1, "labels": []} in payload["serviceLinks"]


def test_map_payload_channels_fold_wildcard_subscriptions(tmp_path):
    from tailorkit.api import _map_payload
    files = {
        "docker-compose.yml": "services:\n  a:\n    build: ./a\n  b:\n    build: ./b\n",
        "a/p.py": "import nats\nasync def f(nc):\n    await nc.publish('orders.eu.created', b'')\n",
        "b/c.py": "import nats\nasync def f(nc):\n    await nc.subscribe('orders.*.created')\n",
    }
    channels = _map_payload(build_map(make(tmp_path, files)))["channels"]
    assert [(c["topic"], c["producers"], c["consumers"]) for c in channels] == [("orders.eu.created", ["a"], ["b"])]

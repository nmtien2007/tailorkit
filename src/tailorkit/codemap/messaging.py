"""Message-queue publish/consume sites (Kafka, RabbitMQ, NATS, NestJS microservices) found with tree-sitter.

A site is only reported when the file imports a library of that broker, so `.send(` in unrelated code is ignored.
Topic names come from string literals or constants visible in the file; anything else is kept as an unresolved
reference (resolved later across files by the builder) and never guessed.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from ..security import find_secrets

TOPIC_RE = re.compile(r"^[A-Za-z0-9_.\-:/*#>${}@]{1,120}$")
CONST_NAME_RE = re.compile(r"topic|queue|exchange|subject|channel|routing|event|stream|route|destination|pattern", re.I)
_NOT_REF = frozenset({"None", "null", "nil", "true", "false", "True", "False", "undefined", "self", "this", "cls"})
MAX_CONSTS = 200


@dataclass(frozen=True)
class Message:
    role: str  # "publish" | "consume"
    broker: str  # kafka | rabbitmq | nats | nest
    topic: str  # "" while unresolved
    line: int
    ref: str = ""  # identifier that should hold the topic, when it was not a literal


@dataclass(frozen=True)
class Rule:
    broker: str
    role: str
    names: frozenset[str]
    keys: tuple[str, ...] = ()  # normalized keyword / property names that carry the topic, by preference
    pick: str = "first"  # positional strategy: first | last | all | none
    receiver: str = ""  # regex the call's receiver text must match (cuts noise for very generic names like `send`)


def _r(broker: str, role: str, names: str, keys: tuple[str, ...] = (), pick: str = "first", receiver: str = "") -> Rule:
    return Rule(broker, role, frozenset(names.split()), keys, pick, receiver)


RULES = (
    _r("kafka", "publish", "send produce send_and_wait send_message sendMessage Produce ProduceAsync ProducerRecord "
       "Writer WriterConfig Message", ("topic",)),
    _r("kafka", "consume", "subscribe Subscribe SubscribeTopics KafkaConsumer AIOKafkaConsumer ReaderConfig", ("topics", "topic"), "all"),
    _r("kafka", "consume", "KafkaListener", ("topics", "topic", "topicpattern"), "none"),
    _r("rabbitmq", "publish", "basic_publish publish Publish PublishWithContext BasicPublish sendToQueue convertAndSend send",
       ("routingkey", "queue"), "last"),
    _r("rabbitmq", "consume", "basic_consume consume Consume BasicConsume", ("queue",)),
    _r("rabbitmq", "consume", "RabbitListener", ("queues", "queue"), "none"),
    _r("nats", "publish", "Publish publish PublishMsg", ("subject",)),
    _r("nats", "consume", "Subscribe subscribe QueueSubscribe queue_subscribe ChanSubscribe", ("subject",)),
    _r("nest", "consume", "EventPattern MessagePattern", ()),
    _r("nest", "publish", "emit send", (), "first", r"(?i)client|proxy"),
    # AWS SQS / SNS: only calls that name the queue / topic by keyword (boto3 and the JS SDK do), so S3 etc. never match.
    _r("sqs", "publish", "send_message send_message_batch SendMessage SendMessageCommand sendMessage SendMessageBatchCommand "
       "publish Publish PublishCommand PublishBatchCommand", ("queueurl", "topicarn", "queuename"), "none"),
    _r("sqs", "consume", "receive_message ReceiveMessage ReceiveMessageCommand receiveMessage", ("queueurl", "queuename"), "none"),
    _r("sqs", "consume", "SqsListener", ("value", "queues"), "first"),
    # Redis pub/sub and streams (Python / JS; Go passes a context first, so only the keyword form is read there)
    _r("redis", "publish", "publish xadd xAdd", ("stream", "channel")),
    _r("redis", "consume", "subscribe psubscribe pSubscribe", (), "all"),
    # Azure Service Bus
    _r("servicebus", "publish", "get_queue_sender get_topic_sender createSender CreateSender", ("queuename", "topicname")),
    _r("servicebus", "consume", "get_queue_receiver get_subscription_receiver createReceiver CreateReceiver CreateProcessor "
       "acceptSession", ("queuename", "topicname")),
    # Celery (task name is the channel) and BullMQ / Bull (queue name)
    _r("celery", "publish", "send_task", ("name",)),
    _r("celery", "consume", "task shared_task", ("name",), "none"),
    _r("bull", "publish", "Queue", ("name",)),
    _r("bull", "consume", "Worker", ("name",)),
)
_EXACT_TOKENS = {"nats", "pika", "redis", "ioredis", "boto3", "bull", "bullmq", "celery"}  # matched whole, not as substrings
_BROKER_TOKENS = {
    "kafka": ("kafka", "sarama"),
    "rabbitmq": ("amqp", "rabbit", "pika"),
    "nats": ("nats",),
    "sqs": ("sqs", "sns", "boto3"),
    "redis": ("redis", "ioredis"),
    "servicebus": ("servicebus",),
    "celery": ("celery",),
    "bull": ("bull", "bullmq"),
}


def brokers_in(imports: list[str]) -> set[str]:
    found: set[str] = set()
    for spec in imports:
        low = spec.lower()
        tokens = [t for t in re.split(r"[^a-z0-9]+", low) if t]
        for broker, words in _BROKER_TOKENS.items():
            if any(t == w if w in _EXACT_TOKENS else w in t for t in tokens for w in words):
                found.add(broker)
        if "service-bus" in low:
            found.add("servicebus")
        if "nestjs/microservices" in low:
            found.add("nest")
    return found


# -- tree helpers -----------------------------------------------------------------------------------------------------
_STRING_TYPES = {"string", "string_literal", "interpreted_string_literal", "raw_string_literal", "verbatim_string_literal",
                 "template_string"}
_REF_TYPES = {"identifier", "attribute", "member_expression", "field_access", "selector_expression", "member_access_expression"}
_CONTAINERS = {"argument_list", "arguments", "annotation_argument_list", "array", "list", "tuple", "set", "object", "array_initializer",
               "element_value_array_initializer", "literal_value", "literal_element", "expression_list", "parenthesized_expression",
               "argument", "composite_literal", "initializer_expression", "collection_expression"}
_CALLS = {"call", "call_expression", "method_invocation", "invocation_expression"}
_ENV_RECEIVER = re.compile(r"(?i)\benviron(ment)?\b|\benv\b|^System$|^Environment$")
_ENV_GETTERS = {"getenv", "get", "getProperty", "GetEnvironmentVariable"}
_GENERICS = re.compile(r"<[^<>]*>")


def _text(node) -> str:
    return node.text.decode("utf-8", "replace")


def canonical(broker: str, topic: str) -> str:
    """SQS queue URLs and SNS/SQS ARNs name the same queue by their last segment."""
    if broker == "sqs" and ("/" in topic or topic.startswith("arn:")):
        return re.split(r"[/:]", topic.rstrip("/:"))[-1] or topic
    return topic


def last_ident(text: str) -> str:
    while True:
        stripped = _GENERICS.sub("", text)
        if stripped == text:
            break
        text = stripped
    return re.split(r"[.]|\?\.|::", text.strip())[-1].strip("!? ()")


def _norm_key(text: str) -> str:
    return re.sub(r"[^a-z]", "", text.lower())


def string_value(node) -> str | None:
    """The literal's text, or None for interpolated / prefixed-format strings."""
    if any(c.type in ("interpolation", "template_substitution") for c in node.children):
        return None
    text = _text(node)
    if text[:1] in "fF" and text[1:2] in "\"'":
        return None
    text = text.lstrip("rRbBuU@")
    for q in ('"""', "'''", '"', "'", "`"):
        if len(text) >= 2 * len(q) and text.startswith(q) and text.endswith(q):
            return text[len(q):-len(q)]
    return None


def _env_read(node) -> str | None:
    """`os.getenv("X")`, `os.environ.get("X", d)`, `System.getenv("X")` -> "X"; anything else -> None."""
    site = _site(node)
    if not site or site[0] not in _ENV_GETTERS or not _ENV_RECEIVER.search(site[2] or site[0]):
        return None
    first = next((c for c in site[1].named_children if c.type in _STRING_TYPES or c.type == "argument"), None)
    if first is not None and first.type == "argument" and first.named_children:
        first = first.named_children[-1]
    value = string_value(first) if first is not None and first.type in _STRING_TYPES else None
    return value if value and TOPIC_RE.match(value) else None


def _env_index(node) -> str | None:
    """`os.environ["X"]`, `process.env["X"]` -> "X"."""
    obj = node.child_by_field_name("value") or node.child_by_field_name("object")
    idx = node.child_by_field_name("subscript") or node.child_by_field_name("index")
    if obj is None or idx is None or idx.type not in _STRING_TYPES or not _ENV_RECEIVER.search(_text(obj)):
        return None
    value = string_value(idx)
    return value if value and TOPIC_RE.match(value) else None


def _walk_args(node, key: str | None, out: list, depth: int = 0) -> None:
    t = node.type
    if depth > 8:
        return
    if t in _STRING_TYPES:
        out.append((key, "str", string_value(node)))
    elif t in _REF_TYPES:
        name = last_ident(_text(node))
        if name and name not in _NOT_REF:
            out.append((key, "ref", name))
    elif t == "shorthand_property_identifier":
        out.append((_norm_key(_text(node)), "ref", _text(node)))
    elif t in ("pair", "keyword_argument", "element_value_pair", "keyed_element"):
        if t == "keyed_element":
            kids = node.named_children
            k, v = (kids[0], kids[-1]) if len(kids) >= 2 else (None, None)
        else:
            k = node.child_by_field_name("name" if t == "keyword_argument" else "key")
            v = node.child_by_field_name("value")
        if k is not None and v is not None:
            _walk_args(v, _norm_key(_text(k)), out, depth + 1)
    elif t == "argument" and any(c.type == "name_colon" for c in node.children):
        colon = next(c for c in node.children if c.type == "name_colon")
        _walk_args(node.named_children[-1], _norm_key(_text(colon)), out, depth + 1)
    elif t in _CONTAINERS:
        for c in node.named_children:
            _walk_args(c, key, out, depth + 1)
    elif t in _CALLS and (env := _env_read(node)) is not None:
        out.append((key, "ref", env))
    elif t in ("subscript", "subscript_expression") and (env := _env_index(node)) is not None:
        out.append((key, "ref", env))
    elif t != "comment":
        out.append((key, "str", None))  # something dynamic: keep its position so later arguments are not mistaken for it


def _receiver(fn) -> str:
    """Text before the last `.name` of a callee, e.g. `this.client` for `this.client.send`."""
    text = _text(fn)
    return text.rsplit(".", 1)[0] if "." in text else ""


def _site(node):
    """(callee/annotation name, arguments node, receiver text) for a call-like node, else None."""
    t = node.type
    if t in ("call", "call_expression", "invocation_expression"):
        fn, args = node.child_by_field_name("function"), node.child_by_field_name("arguments")
        return (last_ident(_text(fn)), args, _receiver(fn)) if fn is not None and args is not None else None
    if t == "method_invocation":
        name, args, obj = (node.child_by_field_name(f) for f in ("name", "arguments", "object"))
        return (_text(name), args, _text(obj) if obj is not None else "") if name is not None and args is not None else None
    if t == "object_creation_expression":
        typ, args = node.child_by_field_name("type"), node.child_by_field_name("arguments")
        return (last_ident(_text(typ)), args, "") if typ is not None and args is not None else None
    if t == "new_expression":
        ctor, args = node.child_by_field_name("constructor"), node.child_by_field_name("arguments")
        return (last_ident(_text(ctor)), args, "") if ctor is not None and args is not None else None
    if t == "annotation":
        name, args = node.child_by_field_name("name"), node.child_by_field_name("arguments")
        return (last_ident(_text(name)), args, "") if name is not None and args is not None else None
    if t == "composite_literal":
        typ = node.child_by_field_name("type")
        return (last_ident(_text(typ)), node, "") if typ is not None else None
    return None


def _const(node) -> tuple[str, str] | None:
    """(name, literal) for `NAME = "x"`, `const NAME = "x"`, `static final String NAME = "x"`, Go const/var specs."""
    t = node.type
    if t == "assignment":
        name, value = node.child_by_field_name("left"), node.child_by_field_name("right")
    elif t in ("variable_declarator", "const_spec", "var_spec"):
        name, value = node.child_by_field_name("name"), node.child_by_field_name("value")
    else:
        return None
    if name is None or value is None or name.type != "identifier":
        return None
    if value.type == "expression_list" and value.named_children:
        value = value.named_children[0]
    if value.type not in _STRING_TYPES:
        return None
    text = string_value(value)
    return (_text(name), text) if text is not None and TOPIC_RE.match(text) else None


def _targets(rule: Rule, items: list, consts: dict[str, str | None]) -> list[tuple[str, str]]:
    """(topic, unresolved_ref) pairs chosen from the argument items by the rule."""
    chosen: list = []
    for k in rule.keys:
        chosen = [i for i in items if i[0] == k]
        if chosen:
            break
    if not chosen:
        pos = [i for i in items if i[0] is None]
        if rule.pick == "first":
            chosen = pos[:1]
        elif rule.pick == "all":
            chosen = pos
        elif rule.pick == "last":
            chosen = [i for i in pos if (i[1] == "str" and i[2]) or (i[1] == "ref" and consts.get(i[2]))][-1:]
    out: list[tuple[str, str]] = []
    for _, kind, val in chosen:
        if kind == "ref":
            literal = consts.get(val)
            out.append((literal, "") if literal else ("", val))
        elif val is None:
            out.append(("", ""))
        elif TOPIC_RE.match(val):
            out.append((val, ""))
    return out


def extract_messages(root, imports: list[str]) -> tuple[list[Message], dict[str, str]]:
    """Return (messages, topic-like constants of this file). Consts are only kept when their name looks like a channel."""
    brokers = brokers_in(imports)
    sites: list[tuple[str, int, list, str]] = []
    consts: dict[str, str | None] = {}
    stack = [root]
    while stack:
        node = stack.pop()
        stack.extend(reversed(node.children))
        c = _const(node)
        if c:
            consts[c[0]] = c[1] if consts.get(c[0], c[1]) == c[1] else None  # conflicting redefinition -> ambiguous
        if not brokers:
            continue
        s = _site(node)
        if s and any(s[0] in r.names for r in RULES if r.broker in brokers):
            items: list = []
            _walk_args(s[1], None, items)
            sites.append((s[0], node.start_point[0] + 1, items, s[2]))
    seen: set[tuple[str, str, int, str]] = set()
    messages: list[Message] = []
    for name, line, items, receiver in sites:
        for rule in RULES:
            if rule.broker not in brokers or name not in rule.names or (rule.receiver and not re.search(rule.receiver, receiver)):
                continue
            for topic, ref in _targets(rule, items, consts):
                if (rule.role, topic, line, ref) in seen:
                    continue
                seen.add((rule.role, topic, line, ref))
                messages.append(Message(rule.role, rule.broker, topic, line, ref))
    # Cross-file candidates: channel-looking names first, then separator-shaped values (`order.created`); never secrets.
    usable = {k: v for k, v in sorted(consts.items())
              if v and not find_secrets(f"{k} = {v}") and (CONST_NAME_RE.search(k) or re.search(r"[.:/-]", v))}
    ranked = sorted(usable.items(), key=lambda kv: (not CONST_NAME_RE.search(kv[0]), kv[0]))
    return messages, dict(ranked[:MAX_CONSTS])

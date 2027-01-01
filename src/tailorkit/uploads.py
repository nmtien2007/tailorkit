"""Agents, skills and commands the user uploads (.md files, folders or .zip).

They are read in memory and never written to disk here. In the toolkit they behave like the project's own files:
kept word for word unless edited, but always shipped, together with the other files of a skill folder.
"""
from __future__ import annotations

import base64
import binascii
import io
import re
import zipfile
from pathlib import PurePosixPath
from typing import Any

from . import extensions
from .imported import NAME_RE, ImportedFile, _parse
from .renderers import RenderedFile
from .security import is_secret_path

MAX_ENTRIES = 500
MAX_FILE_BYTES = 200_000
MAX_TOTAL_BYTES = 2_000_000
NOISE = ("__MACOSX", ".git", "node_modules", "__pycache__", ".DS_Store")
# files of a project setup that are not agents, skills or commands
NOT_ITEMS = ("claude.md", "agents.md", "readme.md", "readme-install.md", "merge-report.md")


def _decode(data: bytes) -> str | None:
    if b"\0" in data:
        return None
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None


def _clean_path(path: str) -> str | None:
    parts = [p for p in path.replace("\\", "/").split("/") if p not in ("", ".")]
    if not parts or ".." in parts or ":" in "".join(parts) or len("/".join(parts)) > 300:
        return None
    return "/".join(parts)


def _unzip(name: str, data: bytes, skipped: list[str]) -> list[tuple[str, bytes]]:
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise ValueError(f"{name} is not a readable .zip file") from exc
    infos = [i for i in archive.infolist() if not i.is_dir()]
    if len(infos) > MAX_ENTRIES:
        raise ValueError(f"{name} holds more than {MAX_ENTRIES} files")
    found = []
    for info in infos:
        # checked before reading: a small archive can unpack into something huge
        if info.file_size > MAX_FILE_BYTES:
            skipped.append(f"{info.filename}: larger than {MAX_FILE_BYTES // 1000} kB")
            continue
        try:
            found.append((info.filename, archive.read(info)))
        except (RuntimeError, NotImplementedError, zipfile.BadZipFile):
            skipped.append(f"{info.filename}: cannot be unpacked (encrypted or damaged)")
    return found


def _entries(files: list[dict[str, Any]], skipped: list[str]) -> dict[str, str]:
    """path -> text of everything readable that was sent."""
    raw: list[tuple[str, bytes]] = []
    for file in files:
        try:
            name, data = str(file["path"]), base64.b64decode(file["data"], validate=True)
        except (KeyError, TypeError, binascii.Error) as exc:
            raise ValueError("each file needs a 'path' and base64 'data'") from exc
        raw += _unzip(name, data, skipped) if name.lower().endswith(".zip") else [(name, data)]
    texts: dict[str, str] = {}
    total = 0
    for name, data in raw:
        path = _clean_path(name)
        if path is None:
            skipped.append(f"{name[:120]}: unsafe path")
        elif any(part in NOISE for part in path.split("/")):
            continue
        elif is_secret_path(path):
            skipped.append(f"{path}: may hold secrets")
        elif len(data) > MAX_FILE_BYTES:
            skipped.append(f"{path}: larger than {MAX_FILE_BYTES // 1000} kB")
        elif (text := _decode(data)) is None:
            skipped.append(f"{path}: not a text file")
        else:
            total += len(data)
            texts[path] = text
    if total > MAX_TOTAL_BYTES:
        raise ValueError(f"the upload is larger than {MAX_TOTAL_BYTES // 1_000_000} MB of text")
    return texts


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:64]


def _item(kind: str, fallback: str, form: str, text: str, extras: list[dict[str, str]], source: str) -> dict[str, Any]:
    parsed = _parse(kind, fallback, source, "claude-code", text)
    declared = parsed.meta.get("name")
    name = _slug(declared if isinstance(declared, str) and declared.strip() else fallback) or "item"
    return {"kind": parsed.kind, "name": name, "form": form, "text": text, "files": extras, "source": source,
            "description": parsed.description, "kindFixed": form == "skill" or "/agents/" in f"/{source}" or "/commands/" in f"/{source}"}


def parse_upload(files: list[dict[str, Any]]) -> dict[str, Any]:
    """{"items": [...], "hooks": [...], "mcpServers": [...], "skipped": [...]} from [{"path", "data": base64}]."""
    skipped: list[str] = []
    texts = _entries(files, skipped)
    items: list[dict[str, Any]] = []
    used: set[str] = set()
    # a folder with a SKILL.md is one skill, with everything else in it; the deepest folders claim their files first
    for path in sorted((p for p in texts if PurePosixPath(p).name == "SKILL.md"), key=lambda p: -p.count("/")):
        folder = path.removesuffix("SKILL.md")
        extras = [{"path": p[len(folder):], "text": t} for p, t in sorted(texts.items())
                  if p.startswith(folder) and p != path and p not in used] if folder else []
        used.update({path, *(folder + e["path"] for e in extras)})
        items.append(_item("skill", PurePosixPath(folder).name or "skill", "skill", texts[path], extras, path))
    hooks, servers, consumed = extensions.parse({p: t for p, t in texts.items() if p not in used}, skipped)
    used |= consumed
    for path, text in sorted(texts.items()):
        if path in used:
            continue
        pure = PurePosixPath(path)
        if pure.suffix.lower() != ".md" or pure.name.lower() in NOT_ITEMS or "rules" in pure.parts[:-1]:
            skipped.append(f"{path}: not an agent, skill or command")
            continue
        parsed = _parse("skill", pure.stem, path, "claude-code", text)
        if "agents" in pure.parts[:-1]:
            kind = "agent"
        elif "commands" in pure.parts[:-1]:
            kind = "command"
        else:   # a loose file: a guess the user can change
            kind = "command" if parsed.kind == "command" else "agent" if {"tools", "model", "skills"} & set(parsed.meta) else "skill"
        items.append(_item(kind, pure.stem, "file", text, [], path))
    return {"items": sorted(items, key=lambda i: (i["kind"], i["name"])), "hooks": hooks, "mcpServers": servers, "skipped": skipped}


def _renamed(text: str, name: str) -> str:
    """The same file with its frontmatter `name` matching the name it is exported under."""
    parsed = _parse("skill", name, "", "claude-code", text)
    if not parsed.header or parsed.meta.get("name") in (None, name):
        return text
    header = re.sub(r"(?m)^name:[^\r\n]*", f"name: {name}", parsed.header, count=1)
    return header + text[len(parsed.header):]


def upload_path(upload: dict[str, Any]) -> str:
    name, kind = upload["name"], upload["kind"]
    if kind == "agent":
        return f".claude/agents/{name}.md"
    if kind == "command" and upload["form"] == "file":
        return f".claude/commands/{name}.md"
    return f".claude/skills/{name}/SKILL.md"


def upload_sources(spec: dict[str, Any]) -> list[ImportedFile]:
    sources = []
    for upload in spec.get("uploads", []):
        if not NAME_RE.match(upload["name"]):
            continue
        parsed = _parse(upload["kind"], upload["name"], upload_path(upload), "claude-code", _renamed(upload["text"], upload["name"]))
        parsed.kind = upload["kind"]   # the user's choice in the upload dialog wins over the guess
        parsed.uploaded = True
        sources.append(parsed)
    return sources


def extra_files(spec: dict[str, Any], plan: dict[str, Any]) -> list[RenderedFile]:
    """Scripts and references of the uploaded skills that are switched on."""
    active = {(key[:-1], i["name"]) for key in ("skills", "commands") for i in plan[key] if i["status"] == "active"}
    return [RenderedFile(f"{upload_path(u).removesuffix('SKILL.md')}{f['path']}", f["text"], "doc", "claude-code",
                         origin="imported", user_owned=True)
            for u in spec.get("uploads", []) if (u["kind"], u["name"]) in active and u["form"] == "skill"
            for f in u.get("files", [])]

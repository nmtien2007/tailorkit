"""/api/projects: several projects, each with a saved draft, so nothing has to be scanned again (spec part 4)."""
from __future__ import annotations

import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body

from . import example as sample
from . import store
from .codemap.render import git_commit
from .imported import FOLDERS
from .scanner import ScanError, ScanOptions, scan_project
from .scanner.safefs import SafeRoot
from .spec import build_spec, check_spec

STATE_VERSION = 1
MAX_STATE_BYTES = 10 * 1024 * 1024
MAX_HASHED_FILES = 500
STATUS_WORKERS = 8
LAST_STEP = 7
# the parts of the spec the user can change in the wizard
EDITABLE = ("team", "targets", "options", "architecture", "project")
# files that shape what a scan finds: a change in one of them makes the saved scan out of date
WATCHED = ("CLAUDE.md", "AGENTS.md", "package.json", "pyproject.toml", "requirements.txt", "go.mod", "Cargo.toml",
           "pom.xml", "build.gradle", "Makefile")

router = APIRouter(prefix="/api/projects")


def fingerprint(path: str) -> str:
    """The HEAD commit plus the agents, skills, commands and manifests. Source code is not walked."""
    root = SafeRoot(path)
    files = list(WATCHED)
    folders = [f.rstrip("/") for f in FOLDERS]
    while folders and len(files) < MAX_HASHED_FILES:
        folder = folders.pop()
        for name, is_dir in root.list_dir(folder):
            (folders if is_dir else files).append(f"{folder}/{name}")
    digest = hashlib.sha256(str(git_commit(root.root)).encode())
    for rel in sorted(files):
        if (text := root.read_text(rel, 1_000_000)) is not None:
            digest.update(f"\0{rel}\0{text}".encode())
    return digest.hexdigest()


def _status(row: store.Project) -> str:
    try:
        return "ok" if fingerprint(row.path) == row.fingerprint else "changed"
    except (ScanError, OSError):
        return "missing"


def _summary(row: store.Project, status: str | None = None) -> dict[str, Any]:
    return {"id": row.id, "name": row.name, "path": row.path, "updatedAt": row.updated_at,
            "scannedAt": row.scanned_at, "revision": row.revision, "status": status or _status(row)}


def full(row: store.Project) -> dict[str, Any]:
    return {**_summary(row), "state": store.read_state(row.id), "map": store.read_map(row.id)}


def _resolved(path: Any) -> str:
    if not isinstance(path, str) or not path.strip():
        raise ValueError("'path' is required")
    return str(Path(path.strip()).expanduser().resolve())


def _scan(path: str) -> tuple[dict[str, Any], dict[str, Any], str]:
    mark = fingerprint(path)   # before the scan: a change made during it is reported next time
    result = scan_project(path, ScanOptions())
    return result.to_dict(), build_spec(result, path), mark


_GONE = object()


def _merge(old: Any, mine: Any, new: Any) -> Any:
    """Keep what the user changed against the old scan; take the new scan everywhere else."""
    if mine == old:
        return new
    if all(isinstance(v, dict) for v in (old, mine, new)):
        merged = {k: _merge(old.get(k, _GONE), mine.get(k, _GONE), new.get(k, _GONE)) for k in {**new, **mine}}
        return {k: v for k, v in merged.items() if v is not _GONE}
    return mine


def rebase(old: dict[str, Any], mine: dict[str, Any], scanned: dict[str, Any], path: str) -> dict[str, Any]:
    """The user's changes (`mine` against the scan `old`) on top of another scan."""
    spec = dict(scanned)
    for key in EDITABLE:
        value = _merge(old.get(key, _GONE), mine.get(key, _GONE), scanned.get(key, _GONE))
        if value is _GONE:
            spec.pop(key, None)
        else:
            spec[key] = value
    spec["project"] = {**spec["project"], "path": path}
    check_spec(spec)
    return spec


def _rescanned(state: dict[str, Any], path: str) -> tuple[dict[str, Any], str]:
    scan, scanned, mark = _scan(path)
    spec = rebase(state["scanned"], state["spec"], scanned, path)
    return {**state, "scan": scan, "scanned": scanned, "spec": spec}, mark


@router.get("")
def list_all():
    rows = store.list_projects()
    # each status reads a few files of that project; side by side, one slow disk does not hold up the rest
    with ThreadPoolExecutor(STATUS_WORKERS) as pool:
        statuses = list(pool.map(_status, [r for r, _ in rows]))
    projects = [{**_summary(r, s), "latestVersion": latest} for (r, latest), s in zip(rows, statuses, strict=True)]
    return {"projects": projects, "dataDir": str(store.home())}


@router.post("")
def add(body: dict[str, Any] = Body(...)):
    """Scan a folder and keep it. A folder that is already kept is returned as it is, without a scan."""
    path = str(sample.prepare()) if body.get("example") is True else _resolved(body.get("path"))
    if row := store.find(path):
        return {"id": row.id, "created": False}
    scan, spec, mark = _scan(path)
    state = {"schemaVersion": STATE_VERSION, "scan": scan, "scanned": spec, "spec": spec,
             "answers": {}, "overrides": None, "step": 1}
    return {"id": store.create(path, spec["project"]["name"], mark, state).id, "created": True}


@router.get("/{project_id}")
def open_project(project_id: str):
    return full(store.get(project_id))


@router.put("/{project_id}/draft")
def save_draft(project_id: str, body: dict[str, Any] = Body(...)):
    row = store.get(project_id)
    revision, draft = body.get("revision"), body.get("draft")
    if not isinstance(revision, int) or not isinstance(draft, dict):
        raise ValueError("'revision' and 'draft' are required")
    spec, answers, overrides, step = (draft.get(k) for k in ("spec", "answers", "overrides", "step"))
    if not isinstance(spec, dict) or not isinstance(answers, dict) or not isinstance(overrides, (dict, type(None))):
        raise ValueError("the draft has the wrong shape")
    if not isinstance(step, int) or not 1 <= step <= LAST_STEP:
        raise ValueError("unknown step")
    if not isinstance(spec.get("project"), dict) or spec["project"].get("path") != row.path:
        raise ValueError("the draft belongs to another project")
    if len(json.dumps(draft)) > MAX_STATE_BYTES:
        raise ValueError("the draft is too large")
    old = store.read_state(project_id)
    state = {**old, "spec": spec, "answers": answers, "overrides": overrides, "step": step}
    # moving between steps is not an edit
    edited = any(state[k] != old[k] for k in ("spec", "answers", "overrides"))
    return {"revision": store.update(project_id, revision, state, edited=edited).revision}


@router.post("/{project_id}/rescan")
def rescan(project_id: str):
    row = store.get(project_id)
    state, mark = _rescanned(store.read_state(project_id), row.path)
    return full(store.update(project_id, row.revision, state, edited=False, fingerprint=mark))


@router.patch("/{project_id}")
def change(project_id: str, body: dict[str, Any] = Body(...)):
    """Rename, or point at the folder's new place."""
    row = store.get(project_id)
    state = store.read_state(project_id)
    name, path, mark = None, None, None
    if "path" in body:
        path = _resolved(body["path"])
        state, mark = _rescanned(state, path)
    if "name" in body:
        name = str(body["name"]).strip()[:100]
        if not name:
            raise ValueError("the name cannot be empty")
        state["spec"] = {**state["spec"], "project": {**state["spec"]["project"], "name": name}}
    return _summary(store.update(project_id, row.revision, state, edited=True, name=name, path=path, fingerprint=mark))


@router.delete("/{project_id}")
def remove(project_id: str):
    store.delete(project_id)
    return {"deleted": project_id}

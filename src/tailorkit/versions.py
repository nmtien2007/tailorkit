"""/api/projects/{id}/versions: read-only milestones of a project, each exportable as it was (spec part 4).

A version keeps what was rendered. What depends on the project folder (clashes, diffs, README, manifest) is made
again at export time, so a zip never overwrites work done in the project since."""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict
from typing import Any

from fastapi import APIRouter, Body
from fastapi.responses import JSONResponse, Response

from . import __version__, projects, store
from .benchmark.sandbox import content_shas, hash_toolkit
from .bundle import ExportBlocked, Rendered, Toolkit, download_name, export_zip, package, render_toolkit
from .extensions import PRIVATE_KINDS, SCRIPT_DIRS
from .renderers import RenderedFile, RenderResult, UnsupportedTarget
from .scanner import ScanError
from .scanner.safefs import SafeRoot
from .security import find_secrets
from .spec import check_spec

MAX_NOTE = 200
MAX_OWN_FILE_BYTES = 200_000
# made on the way to throwing work away: the draft is kept even when nothing can be built from it
SAFETY_REASONS = ("before-reset", "before-open")

router = APIRouter(prefix="/api/projects/{project_id}/versions")


def _summary(row: store.Version) -> dict[str, Any]:
    return {"number": row.number, "note": row.note, "reason": row.reason, "createdAt": row.created_at,
            "exportable": row.toolkit_hash is not None}


def _own_files(path: str, spec: dict[str, Any]) -> dict[str, str]:
    """The project's own agents, skills and commands as they are now."""
    try:
        root = SafeRoot(path)
    except ScanError:
        return {}
    found: dict[str, str] = {}
    for item in spec.get("existingToolkit", []):
        if item["kind"] in ("agent", "skill", "command"):
            text = root.read_text(item["path"], MAX_OWN_FILE_BYTES)
            if text is not None and not find_secrets(text):
                found[item["path"]] = text
    return found


def _stored(rendered: Rendered | None) -> tuple[dict[str, Any], dict[str, str]]:
    """The rendered toolkit as metadata plus file contents."""
    if rendered is None:
        return {"tailorkitVersion": __version__, "rendered": None, "paths": []}, {}
    files = {f.path: f.content for f in rendered.result.files}
    listed = [{k: v for k, v in asdict(f).items() if k != "content"} for f in rendered.result.files]
    meta = {"spec": rendered.spec, "notes": rendered.notes, "bodies": rendered.bodies, "ownSetup": rendered.own_setup,
            "warnings": rendered.result.warnings, "roster": rendered.result.roster, "estimates": rendered.result.estimates,
            "files": listed, "toolFiles": sorted(rendered.tool_files)}
    files |= rendered.tool_files
    return {"tailorkitVersion": __version__, "rendered": meta, "paths": sorted(files)}, files


def _forget_deleted(spec: dict[str, Any]) -> None:
    """Drop the project's files that are gone since the version was saved, so nothing counts as clashing with them.
    With no readable folder there is no telling, and all of them are kept."""
    try:
        root = SafeRoot(spec["project"]["path"])
    except ScanError:
        return
    if "existingToolkit" in spec:
        spec["existingToolkit"] = [i for i in spec["existingToolkit"] if root.exists(i["path"])]


def _load(project_id: str, number: int) -> Toolkit:
    """The version fitted to the project as it is now."""
    row = store.get(project_id)
    _, meta, files, _ = store.read_version(project_id, number)
    kept = meta["rendered"]
    if kept is None:
        raise ValueError(f"version {number} has no files: the toolkit could not be built when it was saved")
    result = RenderResult([RenderedFile(content=files[f["path"]], **f) for f in kept["files"]], kept["warnings"],
                          kept["roster"], kept["estimates"])
    spec = kept["spec"]
    spec["project"]["path"] = row.path   # the folder may have moved since
    _forget_deleted(spec)
    return package(Rendered(spec, kept["notes"], result, {p: files[p] for p in kept["toolFiles"]}, kept["bodies"],
                            kept["ownSetup"]))


@router.get("")
def list_all(project_id: str):
    return {"versions": [_summary(v) for v in store.list_versions(project_id)]}


@router.post("")
def create(project_id: str, body: dict[str, Any] = Body(...)):
    """Keep the saved draft and what it builds. `spec` is the one the screen previews. Work that is already kept
    is not kept a second time."""
    row = store.get(project_id)
    reason, spec = body.get("reason"), body.get("spec")
    if reason not in store.REASONS:
        raise ValueError("unknown reason")
    if body.get("revision") != row.revision:
        raise store.Conflict("this project was changed elsewhere (another tab?): reload it")
    rendered = None
    if spec is not None:
        if not isinstance(spec, dict) or not isinstance(spec.get("project"), dict) or spec["project"].get("path") != row.path:
            raise ValueError("the toolkit belongs to another project")
        try:
            check_spec(spec)
            rendered = render_toolkit(spec)
        except (ValueError, ScanError, UnsupportedTarget):   # SpecError is a ValueError
            if reason not in SAFETY_REASONS:
                raise
    elif reason not in SAFETY_REASONS:
        raise ValueError("'spec' is required")

    state = store.read_state(project_id)
    meta, files = _stored(rendered)
    toolkit_hash = None
    if rendered:
        built = package(rendered)
        if not built.blocked:
            # the same files, and so the same hash, as a benchmark run of this toolkit
            toolkit_hash = hash_toolkit(content_shas({f.path: f.content for f in built.result.files
                                                     if f.changed and f.kind not in PRIVATE_KINDS and not f.path.startswith(SCRIPT_DIRS)}))
    own = _own_files(row.path, state["spec"])
    meta["projectPaths"] = sorted(own)
    content = {"draft": {k: state[k] for k in ("spec", "answers", "overrides")}, "files": files}
    digest = hashlib.sha256(json.dumps(content, sort_keys=True).encode()).hexdigest()
    version, made = store.create_version(
        project_id, note=str(body.get("note") or "").strip()[:MAX_NOTE], reason=reason, digest=digest,
        toolkit_hash=toolkit_hash, state=state, meta=meta, files=files, project_files=own)
    return {**_summary(version), "created": made}


@router.get("/{number}")
def show(project_id: str, number: int):
    """What exporting this version would give now."""
    built = _load(project_id, number)
    return {"files": [{"path": p, "content": built.zip_files[p]} for p in sorted(built.zip_files)],
            "conflicts": built.conflicts, "blocked": built.blocked, "issues": [i.to_dict() for i in built.issues]}


@router.post("/{number}/export")
def export(project_id: str, number: int):
    built = _load(project_id, number)
    try:
        data = export_zip(built)
    except ExportBlocked as exc:
        return JSONResponse({"error": "export blocked", "issues": [i.to_dict() for i in exc.issues]}, status_code=409)
    return Response(data, media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{download_name(built.spec, number)}"'})


@router.post("/{number}/open")
def open_as_draft(project_id: str, number: int):
    """Put the version's work back into the draft, on top of the current scan."""
    row = store.get(project_id)
    kept, _, _, project_files = store.read_version(project_id, number)
    state = store.read_state(project_id)
    spec = projects.rebase(kept["scanned"], kept["spec"], state["scanned"], row.path)
    draft = {**state, "spec": spec, "answers": kept["answers"], "overrides": kept["overrides"]}
    row = store.update(project_id, row.revision, draft, edited=True)
    now = _own_files(row.path, state["scanned"])
    changed = sorted(p for p, text in project_files.items() if now.get(p) != text)
    return {"project": projects.full(row), "changedFiles": changed}


@router.delete("/{number}")
def remove(project_id: str, number: int):
    store.delete_version(project_id, number)
    return {"deleted": number}

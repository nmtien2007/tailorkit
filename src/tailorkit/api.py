"""Local FastAPI app (SPEC 10, 11): binds to 127.0.0.1 only, rejects foreign Origin/Host.

Only a benchmark run (benchmark/web.py) reaches the network, through Claude Code."""
from __future__ import annotations

import os
import posixpath
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, FastAPI, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import __version__
from . import example as sample
from .benchmark.web import router as bench_router
from .bundle import ExportBlocked, Toolkit, build_toolkit, export_zip
from .codemap import build_map
from .codemap.builder import default_cache_dir, module_of
from .planner import plan_toolkit
from .questions import apply_answers, build_questions
from .renderers import UnsupportedTarget
from .renderers.claude_code import suggested_bodies
from .scanner import ScanError, ScanOptions, scan_project
from .spec import SpecError, build_spec, check_spec

LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]"}
WEB_DIR = Path(__file__).parent / "webui"   # built UI (`make web`)
MAX_MAP_NODES = 1500
MAX_BROWSE_ENTRIES = 2000
ERROR_STATUS: dict[type[Exception], int] = {ScanError: 400, SpecError: 422, ValueError: 422, UnsupportedTarget: 501}


def _host_only(value: str) -> str:
    return value.rsplit(":", 1)[0] if value.count(":") == 1 or value.startswith("[") and "]:" in value else value


def _entry(e: os.DirEntry[str]) -> dict[str, Any]:
    try:
        is_dir, modified = e.is_dir(), e.stat().st_mtime
    except OSError:  # broken link, or no permission
        is_dir, modified = False, None
    return {"name": e.name, "path": e.path, "isDir": is_dir, "modified": modified}


def _places() -> list[dict[str, str]]:
    """Sidebar shortcuts: home, the usual user folders that exist, and the drive roots."""
    home = Path.home()
    places = [{"name": "Home", "path": str(home), "kind": "home"}]
    places += [{"name": n, "path": str(home / n), "kind": "folder"}
               for n in ("Desktop", "Documents", "Downloads") if (home / n).is_dir()]
    drives = getattr(os, "listdrives", None)  # Windows, Python 3.12+
    places += [{"name": r, "path": r, "kind": "drive"} for r in drives()] if drives else [
        {"name": "Computer", "path": home.anchor, "kind": "drive"}]
    return places


def _required_path(body: dict[str, Any]) -> str:
    path = body.get("path")
    if not isinstance(path, str) or not path:
        raise ValueError("'path' is required")
    return path


def _checked_spec(body: dict[str, Any]) -> dict[str, Any]:
    spec = body["spec"]
    check_spec(spec)
    return spec


def _service_links(cm: Any) -> list[dict[str, Any]]:
    """Service-to-service links the UI draws: message topics, literal HTTP calls and shared imports, one entry per kind and pair."""
    names = {s["name"] for s in cm.services}
    topics: dict[tuple[str, str], list[str]] = {}
    for a, b, topic in cm.message_flows:
        if a in names and b in names:
            topics.setdefault((a, b), []).append(topic)
    links = [{"from": a, "to": b, "kind": "message", "count": len(t), "labels": sorted(t)[:6]} for (a, b), t in sorted(topics.items())]
    links += [{"from": a, "to": b, "kind": "http", "count": n, "labels": []} for a, b, n in cm.http_flows]
    links += [{"from": a, "to": b, "kind": "import", "count": n, "labels": []} for a, b, n in cm.service_edges]
    return links


def _map_payload(cm: Any) -> dict[str, Any]:
    """The codebase map as the UI draws it: the most important MAX_MAP_NODES files and the edges between them."""
    score = dict(cm.hotspots)
    degree = dict(cm.graph.degree())
    ranked = sorted(cm.files, key=lambda f: (-score.get(f, 0.0), -degree.get(f, 0), f))
    kept = set(ranked[:MAX_MAP_NODES])
    dirs: dict[str, list[str]] = {}
    for rel in cm.files:
        dirs.setdefault(module_of(rel), []).append(posixpath.dirname(rel))
    return {
        "nodes": [{"id": f, "module": module_of(f), "score": round(score.get(f, 0.0), 5),
                   "symbols": [d.name for d in cm.files[f].defs][:12]} for f in ranked[:MAX_MAP_NODES]],
        "edges": [[a, b] for a, b in sorted(cm.graph.edges()) if a in kept and b in kept],
        # path = common directory of the module's files ("" for the project root)
        "modules": [{**m, "path": posixpath.commonpath(dirs[m["name"]])} for m in cm.modules],
        "services": cm.services,
        "serviceLinks": _service_links(cm),
        "entryPoints": cm.entry_points,
        "hotspots": [f for f, _ in cm.hotspots[:15]],
        "cycles": cm.cycles[:20],
        "unsupported": cm.unsupported,
        "warnings": cm.warnings,
        "truncated": len(cm.files) > MAX_MAP_NODES,
    }


def _preview_payload(tk: Toolkit) -> dict[str, Any]:
    estimates = tk.result.estimates
    return {
        "plan": tk.plan, "bodies": suggested_bodies(tk.spec, tk.plan), "notes": tk.notes, "conflicts": tk.conflicts, "blocked": tk.blocked,
        "issues": [i.to_dict() for i in tk.issues], "warnings": tk.result.warnings, "estimates": estimates,
        "files": [{"path": f.path, "kind": f.kind, "origin": f.origin, "userOwned": f.user_owned,
                   "tokens": estimates["files"][f.path], "content": f.content, "diff": tk.diffs.get(f.path)} for f in tk.result.files],
        "disclaimer": "Design-time view derived from configuration. Tailorkit does not run agents or call any AI.",
    }


def _download_name(spec: dict[str, Any]) -> str:
    name = (spec["project"].get("name") or "project").replace("/", "-")[:40]
    return f"tailorkit-{name}-{datetime.now().strftime('%Y%m%d-%H%M%S')}.zip"


# ---------- routes ----------
router = APIRouter(prefix="/api")


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "version": __version__}


@router.post("/browse")
def browse(body: dict[str, Any] = Body(...)):
    """One folder for the project picker: names and dates only, file contents are never read."""
    raw = body.get("path") or "~"
    if not isinstance(raw, str):
        raise ValueError("'path' must be a string")
    show_hidden = body.get("showHidden") is True
    try:
        here = Path(raw).expanduser()
        if not here.is_absolute():
            raise ValueError("use an absolute path")
        here = here.resolve()
        with os.scandir(here) as it:
            found = [e for e in it if show_hidden or not e.name.startswith(".")]
    except (OSError, RuntimeError) as exc:
        raise ValueError(f"cannot open folder: {getattr(exc, 'strerror', None) or exc}") from exc
    entries = sorted((_entry(e) for e in found), key=lambda e: (not e["isDir"], e["name"].lower()))
    return {
        "path": str(here),
        "parent": str(here.parent) if here.parent != here else None,
        "entries": entries[:MAX_BROWSE_ENTRIES],
        "truncated": len(entries) > MAX_BROWSE_ENTRIES,
        "places": _places(),
    }


def _scan_payload(path: str, body: dict[str, Any]) -> dict[str, Any]:
    res = scan_project(path, ScanOptions())
    spec = build_spec(res, str(Path(path).resolve()), team=body.get("team"), targets=body.get("targets"), options=body.get("options"))
    return {"scan": res.to_dict(), "spec": spec, "questions": build_questions(spec)}


@router.post("/scan")
def scan(body: dict[str, Any] = Body(...)):
    return _scan_payload(_required_path(body), body)


@router.post("/example")
def example(body: dict[str, Any] = Body(default={})):
    """Same answer as /scan, for a copy of the bundled sample project: lets a new user see a full run."""
    return _scan_payload(str(sample.prepare()), body)


@router.post("/questions")
def questions(body: dict[str, Any] = Body(...)):
    return {"questions": build_questions(_checked_spec(body))}


@router.post("/answers")
def answers(body: dict[str, Any] = Body(...)):
    spec = apply_answers(body["spec"], body.get("answers", {}))
    return {"spec": spec, "questions": build_questions(spec)}


@router.post("/plan")
def plan(body: dict[str, Any] = Body(...)):
    plan_, notes = plan_toolkit(_checked_spec(body))
    return {"plan": plan_, "notes": notes}


@router.post("/map")
def codebase_map(body: dict[str, Any] = Body(...)):
    return _map_payload(build_map(_required_path(body), cache_dir=default_cache_dir()))


@router.post("/preview")
def preview(body: dict[str, Any] = Body(...)):
    return _preview_payload(build_toolkit(_checked_spec(body)))


@router.post("/export")
def export(body: dict[str, Any] = Body(...)):
    spec = _checked_spec(body)
    try:
        data = export_zip(build_toolkit(spec))
    except ExportBlocked as exc:
        return JSONResponse({"error": "export blocked", "issues": [i.to_dict() for i in exc.issues]}, status_code=409)
    return Response(data, media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{_download_name(spec)}"'})


# ---------- app wiring ----------
def _is_local(host_header: str) -> bool:
    return _host_only(host_header) in LOCAL_HOSTS


def _install_local_only_guard(app: FastAPI) -> None:
    @app.middleware("http")
    async def local_only(request: Request, call_next):
        if not _is_local(request.headers.get("host", "")):
            return JSONResponse({"error": "forbidden host"}, status_code=403)
        origin = request.headers.get("origin")
        if origin and not _is_local(origin.split("://", 1)[-1]):
            return JSONResponse({"error": "forbidden origin"}, status_code=403)
        return await call_next(request)


def _install_error_handlers(app: FastAPI) -> None:
    for exc_type, status in ERROR_STATUS.items():
        def handler(_: Request, exc: Exception, status: int = status) -> JSONResponse:
            return JSONResponse({"error": str(exc)}, status_code=status)
        app.add_exception_handler(exc_type, handler)


def create_app() -> FastAPI:
    app = FastAPI(title="Tailorkit", version=__version__)
    _install_local_only_guard(app)
    _install_error_handlers(app)
    app.include_router(router)
    app.include_router(bench_router)
    if WEB_DIR.is_dir():   # mounted last so /api/* wins
        app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="webui")
    return app

"""Local FastAPI app (SPEC 10, 11): binds to 127.0.0.1 only, rejects foreign Origin/Host.

Only a benchmark run (benchmark/web.py) reaches the network, through Claude Code."""
from __future__ import annotations

import os
import posixpath
from pathlib import Path
from typing import Any

import networkx as nx
from fastapi import APIRouter, Body, FastAPI, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import __version__, dashboard, extensions, preferences, projects, store, templates, versions
from . import example as sample
from .benchmark.web import router as bench_router
from .bundle import ExportBlocked, Toolkit, build_toolkit, download_name, export_zip, refresh_hooks
from .codemap import build_map, service_channels
from .codemap.builder import MAX_PARSE_BYTES, default_cache_dir, message_sites, module_of
from .codemap.calls import call_graph
from .codemap.extract import extract_file, grammar_key
from .planner import plan_toolkit
from .questions import apply_answers, build_questions
from .renderers import UnsupportedTarget
from .renderers.claude_code import suggested_bodies
from .scanner import ScanError, ScanOptions, scan_project
from .scanner.safefs import SafeRoot
from .spec import SpecError, build_spec, check_spec
from .uploads import parse_upload

LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]"}
WEB_DIR = Path(__file__).parent / "webui"   # built UI (`make web`)
MAX_MAP_NODES = 1500
MAX_CALL_FILES = 60
MAX_BROWSE_ENTRIES = 2000
MAX_TAGGED_FOLDERS = 200
# a file with one of these names (or suffixes) in a folder says what the project is written in
LANGUAGE_MARKERS = {
    "Python": ("pyproject.toml", "requirements.txt", "setup.py", "Pipfile"),
    "Go": ("go.mod",),
    "Rust": ("Cargo.toml",),
    "Java": ("pom.xml", "build.gradle", "build.gradle.kts"),
    "C#": (".csproj", ".sln"),
    "Ruby": ("Gemfile",),
    "PHP": ("composer.json",),
}
ERROR_STATUS: dict[type[Exception], int] = {
    store.NotFound: 404, store.Conflict: 409, ScanError: 400, SpecError: 422, ValueError: 422, UnsupportedTarget: 501}


def _host_only(value: str) -> str:
    return value.rsplit(":", 1)[0] if value.count(":") == 1 or value.startswith("[") and "]:" in value else value


def _entry(e: os.DirEntry[str]) -> dict[str, Any]:
    try:
        is_dir, modified = e.is_dir(), e.stat().st_mtime
    except OSError:  # broken link, or no permission
        is_dir, modified = False, None
    return {"name": e.name, "path": e.path, "isDir": is_dir, "modified": modified}


def _folder_tag(path: str) -> str | None:
    """Short language label for a folder, from the file names directly inside it. Nothing is opened."""
    try:
        with os.scandir(path) as it:
            names = {e.name for e in it}
    except OSError:
        return None
    # a marker that starts with a dot is a suffix (".csproj"), any other is a whole file name
    tags = [lang for lang, markers in LANGUAGE_MARKERS.items()
            if any(n.endswith(m) if m.startswith(".") else n == m for m in markers for n in names)]
    if "package.json" in names:
        tags.append("TS" if "tsconfig.json" in names else "JS")
    return " / ".join(tags[:2]) or None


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
    # sampled on large projects: exact betweenness is quadratic
    between = nx.betweenness_centrality(cm.graph, k=min(200, len(cm.graph)), seed=1) if len(cm.graph) else {}
    return {
        "nodes": [{"id": f, "module": module_of(f), "score": round(score.get(f, 0.0), 5), "betweenness": round(between.get(f, 0.0), 5),
                   "symbols": [d.name for d in cm.files[f].defs][:12]} for f in ranked[:MAX_MAP_NODES]],
        "edges": [[a, b] for a, b in sorted(cm.graph.edges()) if a in kept and b in kept],
        # path = common directory of the module's files ("" for the project root)
        "modules": [{**m, "path": posixpath.commonpath(dirs[m["name"]])} for m in cm.modules],
        "services": cm.services,
        "serviceLinks": _service_links(cm),
        "channels": service_channels(cm),
        "unresolvedMessages": cm.unresolved_messages,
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
        "plan": tk.plan, "bodies": suggested_bodies(tk.spec, tk.plan) | tk.bodies,
        "notes": tk.notes, "conflicts": tk.conflicts, "blocked": tk.blocked,
        "issues": [i.to_dict() for i in tk.issues], "warnings": tk.result.warnings, "estimates": estimates,
        "files": [{"path": f.path, "kind": f.kind, "origin": f.origin, "userOwned": f.user_owned,
                   "item": f.item, "shipped": f.changed,
                   "suggested": f.suggested, "tokens": estimates["files"][f.path], "content": f.content,
                   "diff": tk.diffs.get(f.path)} for f in tk.result.files],
        "ownSetup": tk.own_setup,
        "hooks": extensions.active_hooks(tk.spec) + refresh_hooks(tk),
        "mcpServers": extensions.active_servers(tk.spec),
        "disclaimer": "Design-time view derived from configuration. Tailorkit does not run agents or call any AI.",
    }


# ---------- routes ----------
router = APIRouter(prefix="/api")


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "version": __version__}


@router.post("/browse")
def browse(body: dict[str, Any] = Body(...)):
    """One folder for the project picker: names, dates and a language label taken from file names; file contents are never read."""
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
    for e in [e for e in entries if e["isDir"]][:MAX_TAGGED_FOLDERS]:
        e["tag"] = _folder_tag(e["path"])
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


@router.post("/projects/{project_id}/map")
def project_map(project_id: str):
    """The map of a kept project, stored so that it is there the next time the project is opened."""
    payload = _map_payload(build_map(store.get(project_id).path, cache_dir=default_cache_dir()))
    store.write_map(project_id, payload)
    return payload


def _read_source(safe: SafeRoot, rel: Any) -> str | None:
    """A source file of the project, or None. A link could point a harmless name at a secret file: only real paths count."""
    if not isinstance(rel, str) or not grammar_key(rel):
        return None
    target = safe.resolve_rel(rel)
    if target is None or target.resolve() != safe.root / rel:
        return None
    return safe.read_text(rel, MAX_PARSE_BYTES)


@router.post("/file")
def source_file(body: dict[str, Any] = Body(...)):
    """One source file, for the inspector. Shown in the local UI only; never cached or exported."""
    rel = body.get("file")
    text = _read_source(SafeRoot(_required_path(body)), rel)
    if text is None:
        raise ValueError("this file cannot be shown")
    symbols = extract_file(rel, text.encode("utf-8"))
    return {"content": text, "imports": [i.lstrip("?") for i in symbols.imports] if symbols else [],
            "definitions": [{"kind": d.kind, "signature": d.signature, "line": d.line} for d in symbols.defs] if symbols else []}


@router.post("/calls")
def calls(body: dict[str, Any] = Body(...)):
    """Function call graph around one file, including what it talks to over topics and queues."""
    root, focus = _required_path(body), body.get("file")
    cm = build_map(root, cache_dir=default_cache_dir())  # parsing is cached; topic names need the whole project
    if not isinstance(focus, str) or focus not in cm.files:
        raise ValueError("this file is not part of the map")

    def imports_of(rel: str) -> list[str]:
        return sorted(cm.graph.successors(rel))

    messages = message_sites(cm)
    topics = {t for t, _, _, rel, _ in messages if rel == focus}
    partners = sorted({rel for t, _, _, rel, _ in messages if t in topics})
    # most relevant first, because the list is capped
    near = [focus, *partners, *imports_of(focus), *sorted(cm.graph.predecessors(focus))]
    near += [g for f in [*imports_of(focus), *partners] for g in imports_of(f)]
    safe = SafeRoot(root)
    sources = {}
    for rel in list(dict.fromkeys(near))[:MAX_CALL_FILES]:
        text = _read_source(safe, rel)
        if text is not None:
            sources[rel] = text.encode("utf-8")
    return call_graph(focus, sources, {f: [g for g in imports_of(f) if g in sources] for f in sources}, messages)


@router.get("/extension-templates")
def extension_templates():
    return {"templates": extensions.library()}


@router.post("/extension-suggestions")
def extension_suggestions(body: dict[str, Any] = Body(...)):
    return {"suggestions": extensions.suggest(_required_path(body), body.get("autonomy"))}


@router.post("/upload")
def upload(body: dict[str, Any] = Body(...)):
    """Reads uploaded agents, skills and commands. Nothing is stored: the client keeps the result and sends it in the spec."""
    files = body.get("files")
    if not isinstance(files, list) or not files:
        raise ValueError("'files' is required")
    return parse_upload(files)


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
                    headers={"Content-Disposition": f'attachment; filename="{download_name(spec)}"'})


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
    app.include_router(projects.router)
    app.include_router(versions.router)
    app.include_router(dashboard.router)
    app.include_router(templates.router)
    app.include_router(preferences.router)
    app.include_router(bench_router)
    if WEB_DIR.is_dir():   # mounted last so /api/* wins
        app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="webui")
    return app

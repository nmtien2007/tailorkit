"""The user's projects and their drafts, kept in Tailorkit's own data folder (spec part 4). Never in the project.

File contents live under data_source/<id>/; the SQLite database is only the index, used through the ORM."""
from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import tempfile
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path, PurePosixPath
from typing import Any

from sqlalchemy import URL, Engine, ForeignKey, Index, create_engine, func, select
from sqlalchemy import delete as delete_rows
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column
from sqlalchemy.orm.exc import StaleDataError
from sqlalchemy.pool import NullPool

SCHEMA = 3
REASONS = ("manual", "export", "before-reset", "before-open")


class NotFound(Exception):
    pass


class Conflict(Exception):
    pass


class Base(DeclarativeBase):
    pass


class SchemaInfo(Base):
    __tablename__ = "schema_info"

    id: Mapped[int] = mapped_column(primary_key=True)
    version: Mapped[int]


class Project(Base):
    __tablename__ = "project"

    id: Mapped[str] = mapped_column(primary_key=True)
    name: Mapped[str]
    path: Mapped[str] = mapped_column(unique=True)
    created_at: Mapped[str]
    updated_at: Mapped[str] = mapped_column(index=True)   # the list is ordered by it
    scanned_at: Mapped[str]
    fingerprint: Mapped[str]
    revision: Mapped[int] = mapped_column(default=0)

    # every UPDATE and DELETE also matches the revision that was read, so two writers cannot both succeed
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class Version(Base):
    __tablename__ = "version"
    __table_args__ = (Index("ix_version_digest", "project_id", "digest"),)

    project_id: Mapped[str] = mapped_column(ForeignKey("project.id"), primary_key=True)
    number: Mapped[int] = mapped_column(primary_key=True)
    note: Mapped[str]
    reason: Mapped[str]
    created_at: Mapped[str]
    toolkit_hash: Mapped[str | None]   # None: it had errors when it was made; benchmark runs record the same hash
    digest: Mapped[str]                # of its content, so that the same work is not kept twice


class VersionCounter(Base):
    """The number the next version gets: numbers of deleted versions are not used again."""
    __tablename__ = "version_counter"

    project_id: Mapped[str] = mapped_column(ForeignKey("project.id"), primary_key=True)
    following: Mapped[int] = mapped_column()

    __mapper_args__ = {"version_id_col": following, "version_id_generator": False}


class SavedTemplate(Base):
    """A flow, a single item, a hook or an MCP server the user kept for use in other projects."""
    __tablename__ = "saved_template"

    id: Mapped[str] = mapped_column(primary_key=True)
    kind: Mapped[str]          # "flow", "item", "hook" or "mcp"
    name: Mapped[str]
    created_at: Mapped[str]
    items: Mapped[str]         # JSON: [{"kind": "agents", "item": {...}}], or the hook or server itself


class Setting(Base):
    __tablename__ = "setting"

    id: Mapped[int] = mapped_column(primary_key=True)
    data: Mapped[str]


def home() -> Path:
    if own := os.environ.get("TAILORKIT_HOME"):
        return Path(own).expanduser().resolve()
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "tailorkit"


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _private_dir(path: Path) -> Path:
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    return path


# lru_cache does not stop two threads from building the same engine, and the page asks several things at once
_setup = threading.Lock()


@lru_cache(maxsize=8)
def _engine(file: Path) -> Engine:
    """One per database file. No pool: requests run on different threads and SQLite connections are cheap."""
    engine = create_engine(URL.create("sqlite", database=str(file)), poolclass=NullPool, connect_args={"timeout": 10})
    Base.metadata.create_all(engine)
    with Session(engine) as session, session.begin():
        info = session.get(SchemaInfo, 1)
        if info is None:
            session.add(SchemaInfo(id=1, version=SCHEMA))
        elif info.version > SCHEMA:
            raise ValueError("this data folder was written by a newer Tailorkit")
        else:
            info.version = SCHEMA   # so far only tables were added, and create_all has made them
    return engine


@contextmanager
def _session() -> Iterator[Session]:
    """One transaction: committed at the end, rolled back on an error. Returned rows stay readable afterwards."""
    file = _private_dir(home()) / "tailorkit.db"
    with _setup:
        if not file.exists():
            os.close(os.open(file, os.O_CREAT | os.O_WRONLY, 0o600))
            _engine.cache_clear()   # the file is new, so the tables have to be made again
        engine = _engine(file)
    with Session(engine, expire_on_commit=False) as session, session.begin():
        yield session


def _folder(project_id: str) -> Path:
    return home() / "data_source" / project_id


def _write_json(path: Path, value: Any) -> None:
    """Whole or not at all; readable by this user only."""
    _private_dir(path.parent)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump(value, out, ensure_ascii=False)
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def _get(session: Session, project_id: str) -> Project:
    row = session.get(Project, project_id)
    if row is None:
        raise NotFound("no such project")
    return row


def list_projects() -> list[tuple[Project, int | None]]:
    """Each project with its latest version number, in one query."""
    query = (select(Project, func.max(Version.number)).outerjoin(Version, Version.project_id == Project.id)
             .group_by(Project.id).order_by(Project.updated_at.desc(), Project.name))
    with _session() as session:
        return [(row, latest) for row, latest in session.execute(query)]


def get(project_id: str) -> Project:
    with _session() as session:
        return _get(session, project_id)


def find(path: str) -> Project | None:
    with _session() as session:
        return session.scalar(select(Project).where(Project.path == path))


def read_state(project_id: str) -> dict[str, Any]:
    try:
        return json.loads((_folder(project_id) / "draft" / "state.json").read_text("utf-8"))
    except (OSError, ValueError) as exc:
        raise ValueError("the saved work of this project cannot be read") from exc


def create(path: str, name: str, fingerprint: str, state: dict[str, Any]) -> Project:
    """A new project for this path, or the one already kept for it."""
    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:40] or "project"
    now = _now()
    row = Project(id=f"{slug}-{secrets.token_hex(4)}", name=name, path=path, created_at=now, updated_at=now,
                  scanned_at=now, fingerprint=fingerprint, revision=0)
    try:
        with _session() as session:
            session.add(row)
            session.flush()   # claims the path before any file is written
            _write_json(_folder(row.id) / "draft" / "state.json", state)
    except IntegrityError:
        if existing := find(path):
            return existing
        raise
    return row


def update(project_id: str, revision: int, state: dict[str, Any], *, edited: bool, name: str | None = None,
           path: str | None = None, fingerprint: str | None = None) -> Project:
    """Save the draft if nobody else has since `revision`. A `fingerprint` marks a new scan."""
    stale = "this project was changed elsewhere (another tab?): reload it"
    try:
        with _session() as session:
            row = _get(session, project_id)
            if row.revision != revision:
                raise Conflict(stale)
            row.revision = revision + 1
            if edited:
                row.updated_at = _now()
            if name is not None:
                row.name = name
            if path is not None:
                row.path = path
            if fingerprint is not None:
                row.fingerprint, row.scanned_at = fingerprint, _now()
            session.flush()   # takes the write lock: only the winner gets to replace the file
            if fingerprint is not None:
                (_folder(project_id) / "codemap" / "map.json").unlink(missing_ok=True)
            _write_json(_folder(project_id) / "draft" / "state.json", state)
    except StaleDataError as exc:
        raise Conflict(stale) from exc
    except IntegrityError as exc:
        raise Conflict("that folder already belongs to another project") from exc
    return row


def delete(project_id: str) -> None:
    """Only Tailorkit's own data. The project folder is never touched."""
    with _session() as session:
        row = _get(session, project_id)   # the id comes from the client: only a known one names a folder
        session.execute(delete_rows(Version).where(Version.project_id == project_id))
        session.execute(delete_rows(VersionCounter).where(VersionCounter.project_id == project_id))
        session.delete(row)
    shutil.rmtree(_folder(project_id), ignore_errors=True)


def read_map(project_id: str) -> dict[str, Any] | None:
    try:
        return json.loads((_folder(project_id) / "codemap" / "map.json").read_text("utf-8"))
    except (OSError, ValueError):
        return None


def write_map(project_id: str, payload: dict[str, Any]) -> None:
    get(project_id)
    _write_json(_folder(project_id) / "codemap" / "map.json", payload)


# ---------- versions: data_source/<id>/v<n>/ ----------
def _safe_file(folder: Path, rel: str) -> Path:
    path = PurePosixPath(rel)
    if path.is_absolute() or ".." in path.parts or not path.parts:
        raise ValueError(f"unsafe file name: {rel}")
    return folder.joinpath(*path.parts)


def _write_text(path: Path, text: str) -> None:
    # every folder on the way is private too: mkdir(parents=True) alone would not make the middle ones so
    for parent in reversed(path.parents):
        if not parent.exists():
            parent.mkdir(mode=0o700, exist_ok=True)
    with open(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="utf-8", newline="") as out:
        out.write(text)


def _read_text(path: Path) -> str:
    with open(path, encoding="utf-8", newline="") as source:
        return source.read()


def list_versions(project_id: str) -> list[Version]:
    with _session() as session:
        _get(session, project_id)
        return list(session.scalars(select(Version).where(Version.project_id == project_id).order_by(Version.number.desc())))


def all_versions() -> list[Version]:
    """Every version of every project, in one query."""
    with _session() as session:
        return list(session.scalars(select(Version)))


def read_version_state(project_id: str, number: int) -> dict[str, Any] | None:
    try:
        return json.loads(_read_text(_folder(project_id) / f"v{number}" / "state.json"))
    except (OSError, ValueError):
        return None


def get_version(project_id: str, number: int) -> Version:
    with _session() as session:
        row = session.get(Version, (project_id, number))
        if row is None:
            raise NotFound("no such version")
        return row


def create_version(project_id: str, *, note: str, reason: str, digest: str, toolkit_hash: str | None,
                   state: dict[str, Any], meta: dict[str, Any], files: dict[str, str],
                   project_files: dict[str, str]) -> tuple[Version, bool]:
    """(version, made now). The folder is written aside and takes its name only once it is complete."""
    folder = _folder(project_id)
    _private_dir(folder)
    staging = Path(tempfile.mkdtemp(prefix=".new-", dir=folder))
    try:
        _write_text(staging / "state.json", json.dumps(state, ensure_ascii=False))
        _write_text(staging / "version.json", json.dumps(meta, ensure_ascii=False))
        for area, content in (("output", files), ("project", project_files)):
            for rel, text in content.items():
                _write_text(_safe_file(staging / area, rel), text)
        for attempt in range(3):
            try:
                return _add_version(project_id, staging, note, reason, digest, toolkit_hash)
            except (IntegrityError, StaleDataError):   # another request took the number
                if attempt == 2:
                    raise Conflict("versions are being saved elsewhere: try again") from None
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    raise AssertionError("unreachable")


def _add_version(project_id: str, staging: Path, note: str, reason: str, digest: str,
                 toolkit_hash: str | None) -> tuple[Version, bool]:
    with _session() as session:
        _get(session, project_id)
        same = session.scalar(select(Version).where(Version.project_id == project_id, Version.digest == digest)
                              .order_by(Version.number.desc()).limit(1))
        if same:
            return same, False
        counter = session.get(VersionCounter, project_id)
        if counter is None:
            number = 1
            session.add(VersionCounter(project_id=project_id, following=2))
        else:
            number = counter.following
            counter.following = number + 1
        row = Version(project_id=project_id, number=number, note=note, reason=reason, created_at=_now(),
                      toolkit_hash=toolkit_hash, digest=digest)
        session.add(row)
        session.flush()
        target = _folder(project_id) / f"v{number}"
        shutil.rmtree(target, ignore_errors=True)   # left by a save that did not finish
        staging.rename(target)
    return row, True


def read_version(project_id: str, number: int) -> tuple[dict[str, Any], dict[str, Any], dict[str, str], dict[str, str]]:
    """(state, meta, output files, the project's own files as they were)."""
    get_version(project_id, number)
    folder = _folder(project_id) / f"v{number}"
    try:
        state = json.loads(_read_text(folder / "state.json"))
        meta = json.loads(_read_text(folder / "version.json"))
        files = {rel: _read_text(_safe_file(folder / "output", rel)) for rel in meta.get("paths", [])}
        project_files = {rel: _read_text(_safe_file(folder / "project", rel)) for rel in meta.get("projectPaths", [])}
    except (OSError, ValueError) as exc:
        raise ValueError(f"version {number} cannot be read") from exc
    return state, meta, files, project_files


def delete_version(project_id: str, number: int) -> None:
    with _session() as session:
        row = session.get(Version, (project_id, number))
        if row is None:
            raise NotFound("no such version")
        session.delete(row)
    shutil.rmtree(_folder(project_id) / f"v{number}", ignore_errors=True)


# ---------- templates and settings ----------
def list_templates() -> list[SavedTemplate]:
    with _session() as session:
        return list(session.scalars(select(SavedTemplate).order_by(SavedTemplate.created_at.desc(), SavedTemplate.name)))


def add_template(kind: str, name: str, items: str) -> SavedTemplate:
    row = SavedTemplate(id=f"my-{secrets.token_hex(6)}", kind=kind, name=name, created_at=_now(), items=items)
    with _session() as session:
        session.add(row)
    return row


def delete_template(template_id: str) -> None:
    with _session() as session:
        row = session.get(SavedTemplate, template_id)
        if row is None:
            raise NotFound("no such template")
        session.delete(row)


def read_settings() -> str | None:
    with _session() as session:
        row = session.get(Setting, 1)
        return row.data if row else None


def write_settings(data: str) -> None:
    with _session() as session:
        session.merge(Setting(id=1, data=data))

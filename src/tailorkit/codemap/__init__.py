"""Builtin codebase-map adapter: tree-sitter extraction + networkx dependency graph.

Offline and deterministic. Never copies string/constant values; secret files are never opened.
"""
from __future__ import annotations

from .builder import CodebaseMap, build_map, service_channels
from .extract import SUPPORTED_LANGUAGES, FileSymbols, extract_file
from .render import render_markdown

__all__ = ["CodebaseMap", "build_map", "service_channels", "FileSymbols", "extract_file", "render_markdown", "SUPPORTED_LANGUAGES"]

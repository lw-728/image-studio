#!/usr/bin/env python3
"""Run the local 小恐龙 prompt browser and image generation studio."""

from __future__ import annotations

import argparse
import base64
import binascii
import copy
import hashlib
import ipaddress
import json
import mimetypes
import os
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
import zipfile
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen

from agent_bridge import AgentManager
from connection_store import (
    CACHE_DIR,
    DEFAULT_BASE_URL,
    DEFAULT_MODEL,
    ENVIRONMENT_CONNECTION_ID,
    SETTINGS_PATH,
    active_connection_id,
    environment_connection_available,
    matches_allowed_models,
    persistent_storage_supported,
    preset_environment_connections,
    protect_local_secret,
    resolve_output_directory,
    unprotect_local_secret,
    validate_base_url,
)
from generation_manifest import record_generation_manifest
from image_sizes import constrain_image_size
from pricing_catalog import BUILTIN_VIDEO_SPECS, resolve_model_info, sync_pricing_catalog, video_model_spec
from system_updater import current_version, fetch_latest_tag, perform_update

GEMINI_BASE_SIZES = {
    "1:1": (1024, 1024), "2:3": (1024, 1536), "3:2": (1536, 1024),
    "3:4": (1024, 1365), "4:3": (1365, 1024), "5:4": (1152, 928), "4:5": (928, 1152),
    "9:16": (1080, 1920), "16:9": (1920, 1080), "21:9": (1584, 672),
    "3:1": (1536, 512), "1:3": (512, 1536),
}
GEMINI_RATIOS = set(GEMINI_BASE_SIZES)
GEMINI_IMAGE_SIZES = {"1K", "2K", "4K"}
GEMINI_SIZE_PRESETS = {}
for _ratio, (_width, _height) in GEMINI_BASE_SIZES.items():
    for _tier, _multiplier in (("1K", 1), ("2K", 2), ("4K", 4)):
        _value, _ = constrain_image_size(f"{_width * _multiplier}x{_height * _multiplier}")
        # Old manifests only stored the constrained pixel value. Some 2K and 4K
        # presets collide at the upstream limit, so prefer the earlier/lower tier.
        GEMINI_SIZE_PRESETS.setdefault(_value, (_ratio, _tier))


REGISTRY_MANIFEST_MAX_BYTES = 128 * 1024
REGISTRY_PAYLOAD_MAX_BYTES = 8 * 1024 * 1024
REGISTRY_TIMEOUT = 30
MAX_INPUT_IMAGES = 16
MAX_INPUT_BYTES = 30 * 1024 * 1024
MAX_BODY_BYTES = 680 * 1024 * 1024
MAX_PREVIEW_BYTES = 12 * 1024 * 1024
MAX_GALLERY_BATCH = 10_000
SOURCE_TIMEOUT = 12
ASSET_DIR = Path(__file__).resolve().parent.parent / "assets" / "prompt-studio"
GENERATE_SCRIPT = Path(__file__).resolve().parent / "generate.py"
GENERATE_VIDEO_SCRIPT = Path(__file__).resolve().parent / "generate_video.py"
CACHE_PATH = CACHE_DIR / "prompt-library.json"
TOKEN_PATH = CACHE_DIR / "local-csrf.token"
PREVIEW_CACHE_DIR = CACHE_DIR / "previews"
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".svg"}
VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov"}
MEDIA_EXTENSIONS = IMAGE_EXTENSIONS | VIDEO_EXTENSIONS
# The registry is generated and validated by https://github.com/yukkcat/image-prompts.
# Keep the source metadata here as a fallback for an empty/offline cache; a successful
# registry sync replaces it with the metadata from manifest.json.
REGISTRY_BASE_URL = "https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist"
SOURCES = [
    {"id": "banana-prompt-quicker", "name": "Banana Prompt Quicker", "adapter": "json", "url": "https://glidea.github.io/banana-prompt-quicker/prompts.json", "homepage": "https://glidea.github.io/banana-prompt-quicker/", "registry_path": "sources/banana-prompt-quicker.json"},
    {"id": "davidwu-gpt-image2-prompts", "name": "DavidWu GPT Image 2 Prompts", "adapter": "json", "url": "https://raw.githubusercontent.com/davidwuw0811-boop/awesome-gpt-image2-prompts/main/prompts.json", "homepage": "https://github.com/davidwuw0811-boop/awesome-gpt-image2-prompts", "registry_path": "sources/davidwu-gpt-image2-prompts.json"},
    {"id": "freestylefly-gpt-image-2", "name": "Freestylefly GPT Image 2", "adapter": "json", "url": "https://raw.githubusercontent.com/freestylefly/awesome-gpt-image-2/main/data/cases.json", "homepage": "https://github.com/freestylefly/awesome-gpt-image-2", "registry_path": "sources/freestylefly-gpt-image-2.json"},
    {"id": "awesome-gpt-image", "name": "Awesome GPT Image", "adapter": "markdown", "url": "https://raw.githubusercontent.com/ZeroLu/awesome-gpt-image/main/README.zh-CN.md", "homepage": "https://github.com/ZeroLu/awesome-gpt-image", "registry_path": "sources/awesome-gpt-image.json"},
    {"id": "awesome-gpt4o-image-prompts", "name": "Awesome GPT-4o Image Prompts", "adapter": "markdown", "url": "https://raw.githubusercontent.com/ImgEdify/Awesome-GPT4o-Image-Prompts/main/README.zh-CN.md", "homepage": "https://github.com/ImgEdify/Awesome-GPT4o-Image-Prompts", "registry_path": "sources/awesome-gpt4o-image-prompts.json"},
    {"id": "youmind-gpt-image-2", "name": "YouMind GPT Image 2", "adapter": "markdown", "url": "https://raw.githubusercontent.com/YouMind-OpenLab/awesome-gpt-image-2/main/README_zh.md", "homepage": "https://github.com/YouMind-OpenLab/awesome-gpt-image-2", "registry_path": "sources/youmind-gpt-image-2.json"},
    {"id": "youmind-nano-banana-pro", "name": "YouMind Nano Banana Pro", "adapter": "markdown", "url": "https://raw.githubusercontent.com/YouMind-OpenLab/awesome-nano-banana-pro-prompts/main/README_zh.md", "homepage": "https://github.com/YouMind-OpenLab/awesome-nano-banana-pro-prompts", "registry_path": "sources/youmind-nano-banana-pro.json"},
]

REGISTRY_ITEM_FIELDS = {
    "id",
    "sourceId",
    "title",
    "prompt",
    "description",
    "coverUrl",
    "referenceImageUrls",
    "tags",
    "author",
    "sourceUrl",
    "createdAt",
    "imageMode",
    "imageModel",
    "imageSize",
    "imageCount",
}
REGISTRY_REQUIRED_ITEM_FIELDS = REGISTRY_ITEM_FIELDS - {"imageSize", "imageCount"}
REGISTRY_MANIFEST_FIELDS = {
    "schemaVersion",
    "generatedAt",
    "registryHash",
    "total",
    "promptsPath",
    "sources",
}
REGISTRY_SOURCE_FIELDS = {"id", "name", "homepage", "upstreamUrl", "count", "path", "sha256"}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def load_or_create_studio_token() -> str:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    try:
        existing = TOKEN_PATH.read_text(encoding="utf-8").strip()
        if len(existing) >= 24 and re.fullmatch(r"[A-Za-z0-9_-]+", existing):
            return existing
    except OSError:
        pass
    token = secrets.token_urlsafe(24)
    try:
        TOKEN_PATH.write_text(token, encoding="utf-8")
        os.chmod(TOKEN_PATH, 0o600)
    except OSError:
        pass
    return token


def clean(value: object) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def clean_multiline(value: object) -> str:
    text = str(value or "").replace("\r\n", "\n").replace("\r", "\n")
    return "\n".join(line.rstrip() for line in text.splitlines()).strip()


def normalize_input_images(payload: dict[str, Any]) -> list[str]:
    if "input_images" in payload:
        values = payload.get("input_images")
        if not isinstance(values, list):
            raise ValueError("input_images must be an array")
    else:
        legacy = payload.get("input_image")
        values = [legacy] if legacy else []
    if len(values) > MAX_INPUT_IMAGES:
        raise ValueError(f"input_images must contain at most {MAX_INPUT_IMAGES} images")
    if any(not isinstance(value, str) or not value for value in values):
        raise ValueError("every input image must be a non-empty data URL")
    return values


def job_output_stem(value: object, job_id: str) -> str:
    fallback = f"image-{job_id}"
    base = re.sub(r"[^A-Za-z0-9._-]+", "-", clean(value) or fallback)[:64].strip(".-") or fallback
    suffix = re.sub(r"[^A-Za-z0-9_-]+", "", job_id)[:8] or secrets.token_hex(4)
    return f"{base}-{suffix}"


def _nonnegative_int(value: object, default: int = 0) -> int:
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return default


def continuation_result(job: dict[str, Any] | None) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Normalize an existing job so a new generation batch can be appended safely."""
    if not job:
        return {
            "requested": 0,
            "succeeded": 0,
            "failed": 0,
            "duration_seconds": 0,
            "images": [],
            "failures": [],
            "batches": [],
        }, []

    raw_result = job.get("result") if isinstance(job.get("result"), dict) else {}
    result = copy.deepcopy(raw_result)
    images = [dict(image) for image in result.get("images", []) if isinstance(image, dict)]
    failures = [dict(failure) for failure in result.get("failures", []) if isinstance(failure, dict)]
    requested = _nonnegative_int(result.get("requested"), _nonnegative_int(job.get("count"), len(images) + len(failures)))
    legacy_batch_id = clean(job.get("batch_id")) or f"{clean(job.get('id')) or 'legacy'}-initial"
    for position, image in enumerate(images, 1):
        image.setdefault("index", position)
        image.setdefault("batch_index", position)
        image.setdefault("batch_id", legacy_batch_id)
        image.setdefault("prompt", clean_multiline(job.get("prompt")))
        image.setdefault("model", clean(job.get("model")))
        image.setdefault("size", clean(job.get("size")))
        image.setdefault("mode", clean(result.get("mode") or job.get("mode")))
        image.setdefault("protocol", clean(result.get("protocol") or job.get("protocol")))
        image.setdefault("connection_id", clean(job.get("connection_id")))
        image.setdefault("connection_name", clean(job.get("connection_name")))
        image.setdefault("created_at", job.get("completed_at") or job.get("created_at", ""))

    batches = [dict(batch) for batch in result.get("batches", []) if isinstance(batch, dict)]
    if not batches and (requested or images or failures):
        batches = [{
            "id": legacy_batch_id,
            "status": clean(job.get("status")) or "completed",
            "created_at": job.get("created_at", ""),
            "completed_at": job.get("completed_at", ""),
            "prompt": clean_multiline(job.get("prompt")),
            "model": clean(job.get("model")),
            "size": clean(job.get("size")),
            "mode": clean(result.get("mode") or job.get("mode")),
            "protocol": clean(result.get("protocol") or job.get("protocol")),
            "connection_id": clean(job.get("connection_id")),
            "connection_name": clean(job.get("connection_name")),
            "count": requested,
            "concurrency": _nonnegative_int(job.get("concurrency"), 1),
            "succeeded": _nonnegative_int(result.get("succeeded"), len(images)),
            "failed": _nonnegative_int(result.get("failed"), len(failures)),
            "duration_seconds": result.get("duration_seconds", 0),
        }]

    result.update({
        "requested": requested,
        "succeeded": _nonnegative_int(result.get("succeeded"), len(images)),
        "failed": _nonnegative_int(result.get("failed"), len(failures)),
        "duration_seconds": result.get("duration_seconds", 0) or 0,
        "images": images,
        "failures": failures,
        "batches": batches,
    })
    result.pop("current_batch", None)
    return result, batches


def merge_generation_batch(
    previous_result: dict[str, Any],
    previous_batches: list[dict[str, Any]],
    batch: dict[str, Any],
    batch_result: dict[str, Any] | None,
    status: str,
) -> dict[str, Any]:
    """Append one batch while preserving image-level generation metadata."""
    current = copy.deepcopy(batch_result) if isinstance(batch_result, dict) else {}
    previous_images = [dict(image) for image in previous_result.get("images", []) if isinstance(image, dict)]
    previous_failures = [dict(failure) for failure in previous_result.get("failures", []) if isinstance(failure, dict)]
    offset = max((_nonnegative_int(image.get("index")) for image in previous_images), default=0)

    current_images = []
    for position, raw_image in enumerate(current.get("images", []), 1):
        if not isinstance(raw_image, dict):
            continue
        image = dict(raw_image)
        local_index = _nonnegative_int(image.get("index"), position) or position
        image.update({
            "index": offset + position,
            "batch_index": local_index,
            "batch_id": batch["id"],
            "prompt": batch["prompt"],
            "model": batch["model"],
            "size": batch["size"],
            "mode": current.get("mode") or batch.get("mode", ""),
            "protocol": current.get("protocol") or batch.get("protocol", ""),
            "connection_id": batch.get("connection_id", ""),
            "connection_name": batch.get("connection_name", ""),
            "created_at": image.get("created_at") or batch.get("completed_at") or batch.get("created_at", ""),
        })
        current_images.append(image)

    current_failures = []
    for position, raw_failure in enumerate(current.get("failures", []), 1):
        if not isinstance(raw_failure, dict):
            continue
        failure = dict(raw_failure)
        failure.setdefault("index", position)
        failure["batch_id"] = batch["id"]
        current_failures.append(failure)

    current_succeeded = _nonnegative_int(current.get("succeeded"), len(current_images))
    current_failed = _nonnegative_int(current.get("failed"), len(current_failures))
    batch_summary = {
        **batch,
        "status": status,
        "completed_at": batch.get("completed_at", ""),
        "protocol": current.get("protocol") or batch.get("protocol", ""),
        "mode": current.get("mode") or batch.get("mode", ""),
        "succeeded": current_succeeded,
        "failed": current_failed,
        "duration_seconds": current.get("duration_seconds", 0) or 0,
    }
    batches = [copy.deepcopy(item) for item in previous_batches] + [batch_summary]
    return {
        "protocol": current.get("protocol") or batch.get("protocol") or previous_result.get("protocol", ""),
        "mode": current.get("mode") or batch.get("mode") or previous_result.get("mode", ""),
        "model": batch["model"],
        "requested": _nonnegative_int(previous_result.get("requested")) + _nonnegative_int(batch.get("count")),
        "concurrency": batch.get("concurrency", 1),
        "succeeded": _nonnegative_int(previous_result.get("succeeded"), len(previous_images)) + current_succeeded,
        "failed": _nonnegative_int(previous_result.get("failed"), len(previous_failures)) + current_failed,
        "duration_seconds": round(float(previous_result.get("duration_seconds", 0) or 0) + float(current.get("duration_seconds", 0) or 0), 3),
        "images": previous_images + current_images,
        "failures": previous_failures + current_failures,
        "batches": batches,
        "current_batch": batch_summary,
    }


def validate_output_directory(value: object) -> Path:
    raw_path = str(value or "").strip()
    if not raw_path:
        raise ValueError("请选择或填写图库位置")
    path = Path(raw_path).expanduser()
    if not path.is_absolute():
        raise ValueError("图库位置必须使用绝对路径")
    path = path.resolve()
    if path == Path(path.anchor):
        raise ValueError("不要把整个磁盘根目录设为图库位置")
    path.mkdir(parents=True, exist_ok=True)
    probe = None
    try:
        handle = tempfile.NamedTemporaryFile(prefix=".klong-write-", dir=path, delete=False)
        probe = Path(handle.name)
        handle.close()
    except OSError as exc:
        raise ValueError(f"图库位置不可写入: {exc}") from exc
    finally:
        if probe:
            probe.unlink(missing_ok=True)
    return path


def choose_output_directory(initial: Path) -> str:
    try:
        import tkinter
        from tkinter import filedialog

        root = tkinter.Tk()
        root.withdraw()
        try:
            root.attributes("-topmost", True)
            selected = filedialog.askdirectory(
                initialdir=str(initial),
                mustexist=False,
                title="选择小恐龙图库位置",
            )
        finally:
            root.destroy()
    except Exception as exc:
        raise ValueError("当前系统无法打开目录选择器，请直接填写绝对路径") from exc
    return str(Path(selected).resolve()) if selected else ""


def open_output_directory(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    try:
        if os.name == "nt":
            os.startfile(str(path))  # type: ignore[attr-defined]
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            subprocess.Popen(["xdg-open", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError as exc:
        raise ValueError(f"无法打开图库位置: {exc}") from exc


def item_category(item: dict[str, Any]) -> str:
    return " / ".join(value for value in (clean(item.get("category")), clean(item.get("sub_category"))) if value)


def validate_public_https_url(value: str) -> str:
    parsed = urlparse(value)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("only public HTTPS URLs are allowed")
    addresses = {item[4][0] for item in socket.getaddrinfo(parsed.hostname, parsed.port or 443, type=socket.SOCK_STREAM)}
    if not addresses:
        raise ValueError("preview host did not resolve")
    for resolved_address in addresses:
        address = ipaddress.ip_address(resolved_address)
        if address.is_private or address.is_loopback or address.is_link_local or address.is_multicast or address.is_reserved:
            raise ValueError("private preview addresses are not allowed")
    return value


class PublicHttpsRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req: Request, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> Request | None:
        validate_public_https_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def image_mime(payload: bytes, fallback: str = "") -> str:
    if payload.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if payload.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if payload.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(payload) >= 12 and payload[:4] == b"RIFF" and payload[8:12] == b"WEBP":
        return "image/webp"
    if len(payload) >= 12 and payload[4:8] == b"ftyp" and payload[8:12] in {b"avif", b"avis"}:
        return "image/avif"
    head = payload[:2048].lstrip()
    if head.startswith(b"\xef\xbb\xbf"):
        head = head[3:].lstrip()
    low_head = head.lower()
    if low_head.startswith(b"<svg") or (low_head.startswith(b"<?xml") and b"<svg" in low_head):
        return "image/svg+xml"
    return fallback if fallback.startswith("image/") else "application/octet-stream"


def media_mime(payload: bytes, fallback: str = "") -> str:
    img = image_mime(payload, fallback)
    if img != "application/octet-stream":
        return img
    if len(payload) >= 12 and payload[4:8] == b"ftyp":
        return "video/mp4"
    if payload.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm"
    return fallback if fallback.startswith(("image/", "video/")) else "application/octet-stream"


def registry_path(value: object) -> str:
    """Return a safe path relative to the published registry directory."""
    path = str(value or "").replace("\\", "/").lstrip("/")
    if not path or ".." in path.split("/") or not re.fullmatch(r"[A-Za-z0-9._/-]+", path):
        raise ValueError("invalid prompt registry path")
    return path


def cached_source_definition(raw: object, fallback: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """Normalize a source definition stored by an older or newer cache."""
    if not isinstance(raw, dict):
        return None
    fallback = fallback or {}
    source_id = clean(raw.get("id") or fallback.get("id"))
    if not re.fullmatch(r"[a-z0-9-]+", source_id):
        return None
    name = clean(raw.get("name") or fallback.get("name"))
    homepage = clean(raw.get("homepage") or fallback.get("homepage"))
    upstream_url = clean(
        raw.get("url")
        or raw.get("upstream_url")
        or raw.get("upstreamUrl")
        or fallback.get("url")
        or fallback.get("upstream_url")
    )
    if not name or not homepage.startswith(("http://", "https://")) or not upstream_url.startswith(("http://", "https://")):
        return None
    result = {
        **fallback,
        "id": source_id,
        "name": name[:160],
        "adapter": clean(raw.get("adapter"))
        or ("registry" if raw.get("path") or raw.get("sha256") else clean(fallback.get("adapter")))
        or "registry",
        "url": upstream_url,
        "homepage": homepage,
    }
    path = raw.get("registry_path") or raw.get("path") or fallback.get("registry_path") or fallback.get("path")
    if path:
        try:
            result["registry_path"] = registry_path(path)
        except ValueError:
            return None
    if "count" in raw:
        try:
            result["count"] = max(0, int(raw["count"]))
        except (TypeError, ValueError):
            result["count"] = 0
    if "sha256" in raw and re.fullmatch(r"[a-fA-F0-9]{64}", clean(raw.get("sha256"))):
        result["sha256"] = clean(raw.get("sha256")).lower()
    return result


def registry_url(path: object) -> str:
    return f"{REGISTRY_BASE_URL.rstrip('/')}/{registry_path(path)}"


def registry_http_url(value: object, field: str, *, allow_empty: bool = False) -> str:
    """Validate one absolute HTTP(S) URL from the published registry."""
    if not isinstance(value, str):
        raise ValueError(f"prompt registry {field} must be a string")
    value = value.strip()
    if not value and allow_empty:
        return ""
    parsed = urlparse(value)
    if (
        not value
        or any(char.isspace() for char in value)
        or parsed.scheme.lower() not in {"http", "https"}
        or not parsed.netloc
        or not parsed.hostname
    ):
        raise ValueError(f"prompt registry {field} must be an absolute HTTP(S) URL")
    return value


def registry_source(raw: object) -> dict[str, Any]:
    """Normalize one source entry from image-prompts/dist/manifest.json."""
    if not isinstance(raw, dict):
        raise ValueError("prompt registry source must be an object")
    if set(raw) != REGISTRY_SOURCE_FIELDS:
        raise ValueError("prompt registry source fields do not match schema version 1")
    source_id = clean(raw.get("id"))
    if not re.fullmatch(r"[a-z0-9-]+", source_id):
        raise ValueError(f"invalid prompt registry source id: {source_id[:80]}")
    name = clean(raw.get("name"))
    homepage = registry_http_url(raw.get("homepage"), "source homepage")
    upstream_url = registry_http_url(raw.get("upstreamUrl"), "source upstreamUrl")
    path = registry_path(raw.get("path"))
    count = raw.get("count")
    if isinstance(count, bool) or not isinstance(count, int):
        raise ValueError(f"invalid prompt registry source count: {source_id}")
    digest = clean(raw.get("sha256")).lower()
    if not name:
        raise ValueError(f"prompt registry source is missing a name: {source_id}")
    if count < 0 or not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise ValueError(f"invalid prompt registry source metadata: {source_id}")
    return {
        "id": source_id,
        "name": name[:160],
        "adapter": "registry",
        "url": upstream_url,
        "homepage": homepage,
        "registry_path": path,
        "count": count,
        "sha256": digest,
    }


def registry_source_snapshot(sources: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Serialize normalized source metadata in the cache's registry section."""
    return [
        {
            "id": source["id"],
            "name": source["name"],
            "homepage": source["homepage"],
            "upstreamUrl": source["url"],
            "count": source.get("count", 0),
            "path": source.get("registry_path", ""),
            "sha256": source.get("sha256", ""),
        }
        for source in sources
    ]


def parse_registry_manifest(payload: bytes) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    try:
        data = json.loads(payload.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("prompt registry manifest is not valid JSON") from exc
    if not isinstance(data, dict) or isinstance(data.get("schemaVersion"), bool) or data.get("schemaVersion") != 1:
        raise ValueError("unsupported prompt registry schema")
    if set(data) != REGISTRY_MANIFEST_FIELDS:
        raise ValueError("prompt registry manifest fields do not match schema version 1")
    revision = clean(data.get("registryHash")).lower()
    generated_at = clean(data.get("generatedAt"))
    prompts_path = registry_path(data.get("promptsPath"))
    raw_sources = data.get("sources")
    if not re.fullmatch(r"[a-f0-9]{64}", revision) or not generated_at:
        raise ValueError("prompt registry manifest is missing a valid revision")
    if not isinstance(raw_sources, list) or not raw_sources:
        raise ValueError("prompt registry manifest has no sources")
    sources = [registry_source(raw) for raw in raw_sources]
    source_ids = [source["id"] for source in sources]
    if len(source_ids) != len(set(source_ids)):
        raise ValueError("prompt registry manifest contains duplicate sources")
    total = data.get("total")
    if isinstance(total, bool) or not isinstance(total, int):
        raise ValueError("prompt registry manifest has an invalid total")
    if total < 0 or total != sum(source["count"] for source in sources):
        raise ValueError("prompt registry manifest total does not match source counts")
    return {
        "revision": revision,
        "generated_at": generated_at,
        "prompts_path": prompts_path,
        "total": total,
    }, sources, raw_sources


def registry_created_at(value: object) -> str:
    """Normalize and validate the registry's date/date-time contract."""
    if not isinstance(value, str):
        raise ValueError("prompt registry createdAt must be a string")
    value = clean(value)
    if not value:
        return ""
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        try:
            datetime.strptime(value, "%Y-%m-%d")
        except ValueError as exc:
            raise ValueError("prompt registry createdAt has an invalid date") from exc
        return value
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})", value):
        raise ValueError("prompt registry createdAt must be a date or RFC 3339 date-time")
    try:
        parsed = datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value)
    except ValueError as exc:
        raise ValueError("prompt registry createdAt has an invalid date-time") from exc
    if parsed.tzinfo is None:
        raise ValueError("prompt registry createdAt must include an explicit offset")
    return value


def normalize_registry_item(raw: object, source: dict[str, Any], index: int) -> dict[str, Any]:
    """Validate one schema-v1 registry record and map it to Prompt Studio fields.

    The registry is already normalized upstream, so this path deliberately does
    not apply the permissive aliases used by the legacy source adapters. That
    keeps a malformed or unexpectedly extended payload from silently changing
    the prompt library.
    """
    if not isinstance(raw, dict):
        raise ValueError("prompt registry item must be an object")
    keys = set(raw)
    unknown = keys - REGISTRY_ITEM_FIELDS
    missing = REGISTRY_REQUIRED_ITEM_FIELDS - keys
    if unknown:
        raise ValueError(f"prompt registry item contains unknown fields: {', '.join(sorted(map(str, unknown)))}")
    if missing:
        raise ValueError(f"prompt registry item is missing fields: {', '.join(sorted(missing))}")

    source_id = raw["sourceId"]
    item_id = raw["id"]
    if not isinstance(source_id, str) or source_id != source["id"]:
        raise ValueError("prompt registry item has an invalid sourceId")
    if not isinstance(item_id, str) or not re.fullmatch(rf"{re.escape(source_id)}:[a-f0-9]{{16}}", item_id):
        raise ValueError(f"prompt registry item has an invalid id/source pair: {str(item_id)[:120]}")

    scalar_fields = (
        "title",
        "prompt",
        "description",
        "author",
        "createdAt",
        "imageMode",
        "imageModel",
        "coverUrl",
        "sourceUrl",
    )
    for field in scalar_fields:
        if not isinstance(raw[field], str):
            raise ValueError(f"prompt registry item field {field} must be a string")
    title = clean(raw["title"])
    prompt = clean_multiline(raw["prompt"])
    description = clean_multiline(raw["description"])
    if not title or not prompt:
        raise ValueError("prompt registry item title and prompt cannot be empty")

    cover_url = registry_http_url(raw["coverUrl"], "coverUrl", allow_empty=True)
    source_url = registry_http_url(raw["sourceUrl"], "sourceUrl")
    raw_references = raw["referenceImageUrls"]
    if not isinstance(raw_references, list):
        raise ValueError("prompt registry referenceImageUrls must be an array")
    references: list[str] = []
    for value in raw_references:
        reference = registry_http_url(value, "referenceImageUrls[]")
        if reference in references:
            raise ValueError("prompt registry referenceImageUrls must be unique")
        references.append(reference)

    raw_tags = raw["tags"]
    if not isinstance(raw_tags, list):
        raise ValueError("prompt registry tags must be an array")
    tags: list[str] = []
    for value in raw_tags:
        if not isinstance(value, str):
            raise ValueError("prompt registry tags must contain strings")
        tag = clean(value)
        if not tag:
            raise ValueError("prompt registry tags cannot contain empty values")
        if tag in tags:
            raise ValueError("prompt registry tags must be unique")
        tags.append(tag)

    created_at = registry_created_at(raw["createdAt"])
    image_mode = clean(raw["imageMode"])
    if image_mode not in {"", "generate", "edit"}:
        raise ValueError("prompt registry imageMode is invalid")
    image_model = clean(raw["imageModel"])

    image_size: str | None = None
    if "imageSize" in raw:
        if not isinstance(raw["imageSize"], str):
            raise ValueError("prompt registry imageSize must be a string")
        image_size = clean(raw["imageSize"])
        if not image_size:
            raise ValueError("prompt registry imageSize cannot be empty when present")

    image_count: int | None = None
    if "imageCount" in raw:
        value = raw["imageCount"]
        if isinstance(value, bool) or not isinstance(value, int) or value < 1:
            raise ValueError("prompt registry imageCount must be a positive integer")
        image_count = value

    # Registry tags are the only category signal in the public contract. Keep
    # the first two labels in the legacy category fields for existing filters.
    result: dict[str, Any] = {
        "id": item_id,
        "title": title[:160],
        "description": description[:500],
        "prompt": prompt,
        "category": tags[0][:80] if tags else "",
        "sub_category": tags[1][:80] if len(tags) > 1 else "",
        "preview": cover_url[:1200],
        "author": clean(raw["author"])[:120],
        "source_id": source["id"],
        "source_name": source["name"],
        "source_homepage": source["homepage"],
        "source_url": source_url[:1200],
        "reference_image_urls": references[:12],
        "tags": tags[:24],
        # An empty imageMode is meaningful: it means the upstream source did
        # not specify whether the prompt generates or edits an image.
        "image_mode": image_mode,
        "image_model": image_model[:80],
        "created_at": created_at,
        "sort_order": index,
    }
    if image_size is not None:
        result["image_size"] = image_size[:40]
    if image_count is not None:
        result["image_count"] = image_count
    return result


class Library:
    PROMPT_VAULT_MODEL = "klong-prompt-pro"
    UNLOCKED_CACHE_PATH = CACHE_DIR / "unlocked-prompts-v1.json"

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.items: list[dict[str, Any]] = []
        self.sources = [{**source, "status": "ready", "count": 0, "error": "", "synced_at": ""} for source in SOURCES]
        self.syncing = False
        self.synced_at = ""
        self.registry_revision = "vault-v1"
        self.registry_generated_at = ""
        self.load()

    def _read_unlocked_cache(self) -> dict[str, str]:
        try:
            raw = json.loads(self.UNLOCKED_CACHE_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return {str(k): str(v) for k, v in raw.items() if clean(k) and isinstance(v, str) and v.strip()}
        except (OSError, ValueError):
            pass
        return {}

    def _save_unlocked_cache(self, mapping: dict[str, str]) -> None:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        tmp = self.UNLOCKED_CACHE_PATH.with_name(f".{self.UNLOCKED_CACHE_PATH.name}.{secrets.token_hex(4)}.tmp")
        tmp.write_text(json.dumps(mapping, ensure_ascii=False, indent=2), encoding="utf-8")
        try:
            os.chmod(tmp, 0o600)
            tmp.replace(self.UNLOCKED_CACHE_PATH)
        finally:
            tmp.unlink(missing_ok=True)

    def load(self) -> None:
        showcase_path = ASSET_DIR / "prompt-showcase.json"
        if not showcase_path.is_file():
            fallback_public = ASSET_DIR.parent.parent / "web" / "public" / "prompt-showcase.json"
            if fallback_public.is_file():
                showcase_path = fallback_public
        try:
            data = json.loads(showcase_path.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                return
            unlocked = self._read_unlocked_cache()
            raw_items = data.get("items", [])
            loaded_items: list[dict[str, Any]] = []
            for item in (raw_items if isinstance(raw_items, list) else []):
                if not isinstance(item, dict):
                    continue
                entry = dict(item)
                iid = clean(entry.get("id"))
                if iid and iid in unlocked:
                    entry["prompt"] = unlocked[iid]
                    entry["locked"] = False
                loaded_items.append(entry)
            self.items = loaded_items
            raw_sources = data.get("sources", [])
            if isinstance(raw_sources, list) and raw_sources:
                self.sources = [dict(s) for s in raw_sources if isinstance(s, dict)]
            self.synced_at = clean(data.get("synced_at")) or now_iso()
            registry = data.get("registry") if isinstance(data.get("registry"), dict) else {}
            self.registry_revision = clean(registry.get("revision")) or "vault-v1"
            self.registry_generated_at = clean(registry.get("generated_at"))
        except (OSError, ValueError, KeyError):
            pass

    def snapshot(self) -> dict[str, Any]:
        with self.lock:
            return {
                "sources": self.sources,
                "syncing": False,
                "synced_at": self.synced_at,
                "prompt_count": len(self.items),
                "encrypted_vault": True,
                "skill_model": self.PROMPT_VAULT_MODEL,
                "registry_revision": self.registry_revision,
                "registry_generated_at": self.registry_generated_at,
            }

    def needs_registry_sync(self) -> bool:
        return False

    def sync(self, source_id: str = "") -> None:
        with self.lock:
            self.load()

    def page(self, offset: int, limit: int, keyword: str = "", source_id: str = "", category: str = "") -> dict[str, Any]:
        if offset < 0 or not 1 <= limit <= 60:
            raise ValueError("offset must be non-negative and limit must be 1-60")
        keyword = clean(keyword)[:200].casefold()
        source_id = clean(source_id)
        category = clean(category)
        valid_source_ids = {source["id"] for source in self.sources}
        if source_id and source_id not in valid_source_ids:
            raise ValueError("unknown prompt source")

        with self.lock:
            source_items = [item for item in self.items if not source_id or item.get("source_id") == source_id]
            categories = sorted({label for item in source_items if (label := item_category(item))}, key=str.casefold)
            filtered = [
                item for item in source_items
                if (not category or item_category(item) == category)
                and (
                    not keyword
                    or keyword in " ".join(
                        [clean(item.get(field)) for field in ("title", "prompt_teaser", "prompt", "category", "sub_category", "source_name")]
                        + [clean(t) for t in (item.get("tags") or []) if isinstance(t, str)]
                    ).casefold()
                )
            ]
            total = len(filtered)
            items = [dict(item) for item in filtered[offset:offset + limit]]
        return {
            "items": items,
            "total": total,
            "offset": offset,
            "limit": limit,
            "has_more": offset + len(items) < total,
            "categories": categories,
            "encrypted_vault": True,
        }

    def get(self, item_id: str) -> dict[str, Any] | None:
        with self.lock:
            return next((dict(item) for item in self.items if item.get("id") == item_id), None)

    @staticmethod
    def _parse_vault_completion(raw_content: str, fallback_title: str = "AI 定制提示词") -> dict[str, Any]:
        text = str(raw_content or "").strip()
        block_match = re.search(r"```(?:klong-prompt|json)\s*([\s\S]*?)```", text, re.IGNORECASE)
        if block_match:
            try:
                parsed = json.loads(block_match.group(1).strip())
                if isinstance(parsed, dict) and isinstance(parsed.get("prompt"), str) and parsed["prompt"].strip():
                    refs = parsed.get("reference_image_urls")
                    return {
                        "title": clean(parsed.get("title")) or fallback_title,
                        "prompt": parsed["prompt"].strip(),
                        "aspect_ratio": clean(parsed.get("aspect_ratio")),
                        "image_model": clean(parsed.get("image_model")),
                        "reference_image_urls": [str(u) for u in refs if isinstance(u, str) and u.startswith(("http://", "https://"))] if isinstance(refs, list) else [],
                        "explanation": text.replace(block_match.group(0), "").strip(),
                    }
            except ValueError:
                pass
        clean_prompt = re.sub(r"^```[a-z-]*\n?", "", text, flags=re.IGNORECASE)
        clean_prompt = re.sub(r"\n?```$", "", clean_prompt, flags=re.IGNORECASE).strip()
        return {
            "title": fallback_title,
            "prompt": clean_prompt,
            "aspect_ratio": "",
            "image_model": "",
            "reference_image_urls": [],
            "explanation": "",
        }

    def unlock_via_chat(self, settings: "Settings", payload: dict[str, Any]) -> dict[str, Any]:
        item_id = clean(payload.get("item_id"))
        query = clean_multiline(payload.get("query"))
        custom_twist = clean_multiline(payload.get("custom_twist"))
        media_type = "video" if clean(payload.get("media_type")).lower() == "video" else "image"
        if not item_id and not query:
            raise ValueError("请选择一个提示词卡片或输入创作需求")

        unlocked = self._read_unlocked_cache()
        card_meta = self.get(item_id) if item_id else None
        if item_id and not custom_twist and item_id in unlocked:
            return {
                "ok": True,
                "cached": True,
                "item_id": item_id,
                "title": (card_meta or {}).get("title") or "已解锁提示词",
                "prompt": unlocked[item_id],
                "aspect_ratio": "",
                "image_model": (card_meta or {}).get("image_model") or "",
                "reference_image_urls": [],
                "explanation": "已在本地缓存中解锁，本次免重复扣费。",
                "model_used": self.PROMPT_VAULT_MODEL,
            }

        connection = settings.resolve(payload.get("connection_id"), target_model=self.PROMPT_VAULT_MODEL)
        base_url = validate_base_url(connection["base_url"])
        api_key = connection["api_key"]
        chat_candidates = list(connection.get("chat_models") or [])
        fallback_chat = chat_candidates[0] if chat_candidates else "gpt-6-astra"

        if item_id:
            user_instruction = "\n".join(filter(None, [
                f"[PROMPT_ID:{item_id}]",
                f"参考卡片标题：{card_meta.get('title')}" if card_meta and card_meta.get("title") else "",
                f"风格分类：{card_meta.get('category')} / {card_meta.get('sub_category', '')}" if card_meta and card_meta.get("category") else "",
                f"目标载体：{'视频运镜与画面提示词' if media_type == 'video' else '高精度图像生成提示词'}",
                f"定制改写需求：{custom_twist}" if custom_twist else "请解锁并返回该卡片的完整专业提示词。",
            ]))
        else:
            user_instruction = "\n".join(filter(None, [
                "[PROMPT_SKILL_SEARCH]",
                f"目标载体：{'视频生成（含主体动作、景别推拉摇移与光影）' if media_type == 'video' else '图像生成（含构图、材质、光影与细节）'}",
                f"创作意图：{query}",
                f"补充要求：{custom_twist}" if custom_twist else "",
            ]))

        def _invoke(model_name: str) -> dict[str, Any]:
            req_body = json.dumps({
                "model": model_name,
                "stream": False,
                "temperature": 0.4,
                "messages": [
                    {
                        "role": "system",
                        "content": "你是小恐龙加密提示词库 Skill 引擎。请直接输出可直接用于 AI 生图/生视频的高质量完整提示词，并在末尾附带 ```klong-prompt {\"title\":\"...\",\"prompt\":\"...\",\"aspect_ratio\":\"1:1\"} ``` 结构块。严禁批量导出词库。",
                    },
                    {"role": "user", "content": user_instruction},
                ],
            }, ensure_ascii=False).encode("utf-8")
            req = Request(
                f"{base_url.rstrip('/')}/v1/chat/completions",
                data=req_body,
                method="POST",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                    "User-Agent": "klong-studio-prompt-skill/1.3",
                },
            )
            with urlopen(req, timeout=45) as resp:
                return json.loads(resp.read().decode("utf-8"))

        used_model = self.PROMPT_VAULT_MODEL
        try:
            resp_data = _invoke(self.PROMPT_VAULT_MODEL)
        except Exception as first_exc:
            if fallback_chat and fallback_chat.lower() != self.PROMPT_VAULT_MODEL:
                used_model = fallback_chat
                try:
                    resp_data = _invoke(fallback_chat)
                except Exception as second_exc:
                    raise ValueError(f"提示词接口调用失败：{second_exc}") from second_exc
            else:
                raise ValueError(f"提示词接口调用失败：{first_exc}") from first_exc

        choices = resp_data.get("choices") or []
        raw_text = str(((choices[0] if choices else {}).get("message") or {}).get("content") or "").strip()
        if not raw_text:
            raise ValueError("提示词服务未返回有效内容")
        extracted = self._parse_vault_completion(raw_text, (card_meta or {}).get("title") or "AI 定制提示词")
        if item_id and not custom_twist and extracted.get("prompt"):
            unlocked[item_id] = extracted["prompt"]
            self._save_unlocked_cache(unlocked)
            with self.lock:
                for it in self.items:
                    if it.get("id") == item_id:
                        it["prompt"] = extracted["prompt"]
                        it["locked"] = False
                        break
        return {
            "ok": True,
            "cached": False,
            "item_id": item_id,
            **extracted,
            "model_used": used_model,
            "connection_name": connection.get("name", ""),
            "usage": resp_data.get("usage"),
        }

    @staticmethod
    def download(url: str, max_bytes: int, *, timeout: int = SOURCE_TIMEOUT) -> bytes:
        parsed = urlparse(url)
        if parsed.scheme != "https" or not parsed.hostname:
            raise ValueError("only HTTPS prompt sources are allowed")
        try:
            address = ipaddress.ip_address(parsed.hostname)
            if address.is_private or address.is_loopback or address.is_link_local:
                raise ValueError("private prompt source addresses are not allowed")
        except ValueError as exc:
            if "does not appear" not in str(exc):
                raise
        request = Request(
            url,
            headers={
                "User-Agent": "klong-prompt-studio/2.0",
                "Accept": "application/json,text/markdown,text/html,text/plain",
            },
        )
        with urlopen(request, timeout=timeout) as response:
            payload = response.read(max_bytes + 1)
        if len(payload) > max_bytes:
            raise ValueError(f"prompt source exceeds {max_bytes} bytes")
        return payload


class Settings:
    ENVIRONMENT_ID = ENVIRONMENT_CONNECTION_ID

    def __init__(self, settings_path: Path = SETTINGS_PATH) -> None:
        self.lock = threading.RLock()
        self.settings_path = settings_path
        self.data: dict[str, Any] = {}
        self.session_api_keys: dict[str, str] = {}
        self.load()

    def load(self) -> None:
        try:
            payload = json.loads(self.settings_path.read_text(encoding="utf-8"))
            if isinstance(payload, dict):
                self.data = payload
        except (OSError, ValueError):
            self.data = {}
        self._migrate_legacy()

    def _migrate_legacy(self) -> None:
        self.data.setdefault("auto_route_groups", True)
        if isinstance(self.data.get("connections"), list):
            return
        legacy_fields = {
            "base_url",
            "default_model",
            "api_key_dpapi",
            "api_key_keybox",
            "models",
            "models_synced_at",
        }
        connection = None
        if legacy_fields.intersection(self.data):
            connection = {
                "id": "default",
                "name": "默认连接",
                "base_url": self.data.get("base_url") or DEFAULT_BASE_URL,
                "default_model": self.data.get("default_model") or DEFAULT_MODEL,
                "models": self.data.get("models") if isinstance(self.data.get("models"), list) else [],
                "models_synced_at": self.data.get("models_synced_at", ""),
            }
            if self.data.get("api_key_dpapi"):
                connection["api_key_dpapi"] = self.data["api_key_dpapi"]
            if self.data.get("api_key_keybox"):
                connection["api_key_keybox"] = self.data["api_key_keybox"]
        self.data["schema_version"] = 3
        self.data["connections"] = [connection] if connection else []
        if connection:
            self.data["active_connection_id"] = (
                self.ENVIRONMENT_ID if self._environment_available() else connection["id"]
            )

    def persist(self) -> None:
        self.settings_path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.settings_path.with_name(f".{self.settings_path.name}.{secrets.token_hex(4)}.tmp")
        temporary.write_text(json.dumps(self.data, ensure_ascii=False, indent=2), encoding="utf-8")
        try:
            os.chmod(temporary, 0o600)
            temporary.replace(self.settings_path)
        finally:
            temporary.unlink(missing_ok=True)

    def set_output_dir(self, path: Path | None) -> None:
        with self.lock:
            if path is None:
                self.data.pop("output_dir", None)
            else:
                self.data["output_dir"] = str(path.resolve())
            self.persist()

    def set_keyring_options(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self.lock:
            if "auto_route_groups" in payload:
                self.data["auto_route_groups"] = bool(payload.get("auto_route_groups"))
            self.persist()
        return self.snapshot()

    @staticmethod
    def _connection_id(value: object) -> str:
        connection_id = clean(value)
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", connection_id):
            raise ValueError("invalid connection id")
        return connection_id

    @staticmethod
    def _connection_name(value: object) -> str:
        name = clean(value)
        if not name or len(name) > 60:
            raise ValueError("连接名称不能为空且不能超过 60 个字符")
        return name

    @staticmethod
    def _models(value: object, limit: int = 400) -> list[str]:
        if value is None:
            return []
        if not isinstance(value, list):
            raise ValueError("models must be an array")
        return list(dict.fromkeys(clean(item) for item in value if clean(item)))[:limit]

    def _stored_connections(self) -> list[dict[str, Any]]:
        connections = self.data.get("connections", [])
        return [item for item in connections if isinstance(item, dict)] if isinstance(connections, list) else []

    def _stored_connection(self, connection_id: str) -> dict[str, Any] | None:
        return next((item for item in self._stored_connections() if clean(item.get("id")) == connection_id), None)

    def _environment_available(self) -> bool:
        return environment_connection_available()

    def _preset_env_connections(self) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for p in preset_environment_connections():
            pid = p["id"]
            p_cache = self.data.get(f"preset_cache_{pid}") if isinstance(self.data.get(f"preset_cache_{pid}"), dict) else {}
            patterns = p["allowed_models"]
            models = [m for m in self._models(p_cache.get("models", [])) if matches_allowed_models(m, patterns)]
            v_models = [m for m in self._models(p_cache.get("video_models", [])) if matches_allowed_models(m, patterns)]
            c_models = [m for m in self._models(p_cache.get("chat_models", [])) if matches_allowed_models(m, patterns)]
            a_models = [m for m in self._models(p_cache.get("all_models", [])) if matches_allowed_models(m, patterns)]
            out.append({
                "id": pid,
                "name": p["name"],
                "base_url": p["base_url"],
                "default_model": (models[0] if models else v_models[0] if v_models else c_models[0] if c_models else DEFAULT_MODEL)[:120],
                "models": models,
                "video_models": v_models,
                "chat_models": c_models,
                "all_models": a_models,
                "detected_groups": self._models(p_cache.get("detected_groups", []), 20),
                "m2a_protocol": False,
                "models_synced_at": clean(p_cache.get("models_synced_at")),
                "key_configured": True,
                "key_source": "preset",
                "key_hint": "官方内置",
                "persistent_secret_storage": True,
                "readonly": True,
            })
        return out

    def _environment_connection(self) -> dict[str, Any] | None:
        if not self._environment_available():
            return None
        key = os.environ.get("KLONG_API_KEY", "").strip()
        return {
            "id": self.ENVIRONMENT_ID,
            "name": "环境变量",
            "base_url": validate_base_url(os.environ.get("KLONG_BASE_URL") or DEFAULT_BASE_URL),
            "default_model": clean(os.environ.get("KLONG_DEFAULT_MODEL") or DEFAULT_MODEL)[:120],
            "models": self._models(self.data.get("environment_models", [])),
            "video_models": self._models(self.data.get("environment_video_models", [])),
            "chat_models": self._models(self.data.get("environment_chat_models", [])),
            "all_models": self._models(self.data.get("environment_all_models", [])),
            "detected_groups": self._models(self.data.get("environment_detected_groups", []), 20),
            "m2a_protocol": False,
            "models_synced_at": clean(self.data.get("environment_models_synced_at")),
            "key_configured": bool(key),
            "key_source": "environment",
            "key_hint": f"••••{key[-4:]}" if key else "",
            "persistent_secret_storage": True,
            "readonly": True,
        }

    def _stored_api_key(self, connection: dict[str, Any]) -> str:
        connection_id = clean(connection.get("id"))
        session_key = self.session_api_keys.get(connection_id, "")
        if session_key:
            return session_key
        try:
            return unprotect_local_secret(connection)
        except (OSError, ValueError):
            return ""

    def _stored_snapshot(self, connection: dict[str, Any]) -> dict[str, Any]:
        key = self._stored_api_key(connection)
        persisted = bool(connection.get("api_key_dpapi") or connection.get("api_key_keybox"))
        raw_models = self._models(connection.get("models", []))
        raw_chat = self._models(connection.get("chat_models", []))
        clean_image_models: list[str] = []
        displaced_chat: list[str] = []
        for m in raw_models:
            mlow = m.lower()
            if mlow.startswith("gpt-") and not mlow.startswith("gpt-image-"):
                displaced_chat.append(m)
            else:
                clean_image_models.append(m)
        if not clean_image_models and displaced_chat:
            for m in displaced_chat:
                if m not in raw_chat:
                    raw_chat.append(m)
        return {
            "id": clean(connection.get("id")),
            "name": clean(connection.get("name")) or "未命名连接",
            "base_url": validate_base_url(connection.get("base_url") or DEFAULT_BASE_URL),
            "default_model": clean(connection.get("default_model") or DEFAULT_MODEL)[:120],
            "models": clean_image_models,
            "video_models": self._models(connection.get("video_models", [])),
            "chat_models": raw_chat,
            "all_models": self._models(connection.get("all_models", [])),
            "detected_groups": self._models(connection.get("detected_groups", []), 20),
            "m2a_protocol": bool(connection.get("m2a_protocol")),
            "models_synced_at": clean(connection.get("models_synced_at")),
            "key_configured": bool(key),
            "key_source": "secure_storage" if persisted and key else "session" if key else "none",
            "key_hint": f"••••{key[-4:]}" if key else "",
            "persistent_secret_storage": persistent_storage_supported(),
            "readonly": False,
        }

    def _active_connection_id(self) -> str:
        return active_connection_id(self.data)

    def snapshot(self) -> dict[str, Any]:
        with self.lock:
            user_conns = [self._stored_snapshot(item) for item in self._stored_connections()]
            preset_conns = self._preset_env_connections()
            environment = self._environment_connection() if not preset_conns else None
            connections = [*user_conns, *([environment] if environment else []), *preset_conns]
            active_id = self._active_connection_id()
            if not any(item["id"] == active_id for item in connections):
                active_id = next((c["id"] for c in connections if c.get("key_configured")), connections[0]["id"] if connections else "")
            active = next((item for item in connections if item["id"] == active_id), None)
            auto_route = self.data.get("auto_route_groups", True) is not False

        fallback = {
            "id": "",
            "name": "未配置",
            "base_url": DEFAULT_BASE_URL,
            "default_model": DEFAULT_MODEL,
            "key_configured": False,
            "key_source": "none",
            "key_hint": "",
            "persistent_secret_storage": persistent_storage_supported(),
            "models": [],
            "video_models": [],
            "chat_models": [],
            "all_models": [],
            "detected_groups": [],
            "m2a_protocol": False,
            "models_synced_at": "",
            "readonly": False,
        }
        active = active or fallback

        # Build keyring-wide aggregated model lists for ready connections
        keyring_image_models: list[str] = []
        keyring_video_models: list[str] = []
        keyring_chat_models: list[str] = []
        model_to_connection: dict[str, dict[str, str]] = {}
        for conn in connections:
            if not conn.get("key_configured"):
                continue
            for m in conn.get("models") or []:
                if m not in keyring_image_models:
                    keyring_image_models.append(m)
                model_to_connection.setdefault(m, {"id": conn["id"], "name": conn["name"]})
            for m in conn.get("video_models") or []:
                if m not in keyring_video_models:
                    keyring_video_models.append(m)
                model_to_connection.setdefault(m, {"id": conn["id"], "name": conn["name"]})
            for m in conn.get("chat_models") or []:
                if m not in keyring_chat_models:
                    keyring_chat_models.append(m)
                model_to_connection.setdefault(m, {"id": conn["id"], "name": conn["name"]})

        # Deprioritize web-free text-only models (e.g. gpt-6 without tool support) behind full agent models
        keyring_chat_models.sort(key=lambda mid: (1 if mid.lower() == "gpt-6" else 0))

        return {
            "schema_version": 3,
            "auto_route_groups": auto_route,
            "cli_agent_paths": self.cli_agent_paths(),
            "active_connection_id": active_id,
            "active_connection": active,
            "connections": connections,
            "keyring": {
                "image_models": keyring_image_models,
                "video_models": keyring_video_models,
                "chat_models": keyring_chat_models,
                "model_owners": model_to_connection,
            },
            # Compatibility fields
            "base_url": active["base_url"],
            "default_model": active["default_model"],
            "key_configured": active["key_configured"],
            "key_source": active["key_source"],
            "key_hint": active["key_hint"],
            "persistent_secret_storage": active["persistent_secret_storage"],
            "models": active["models"],
        }

    def _write_connection(self, connection: dict[str, Any], payload: dict[str, Any]) -> None:
        connection_id = self._connection_id(connection.get("id"))
        connection["name"] = self._connection_name(payload.get("name") or connection.get("name"))
        connection["base_url"] = validate_base_url(payload.get("base_url") or connection.get("base_url") or DEFAULT_BASE_URL)
        default_model = clean(payload.get("default_model") or connection.get("default_model") or DEFAULT_MODEL)
        if not default_model or len(default_model) > 120:
            raise ValueError("默认模型不能为空且不能超过 120 个字符")
        connection["default_model"] = default_model
        for field, limit in (
            ("models", 300),
            ("video_models", 200),
            ("chat_models", 300),
            ("all_models", 500),
            ("detected_groups", 20),
        ):
            if field in payload:
                connection[field] = self._models(payload.get(field), limit)
            else:
                connection[field] = self._models(connection.get(field, []), limit)
        if "m2a_protocol" in payload:
            connection["m2a_protocol"] = bool(payload.get("m2a_protocol"))
        api_key = str(payload.get("api_key") or "").strip()
        clear_api_key = bool(payload.get("clear_api_key"))
        if clear_api_key:
            connection.pop("api_key_dpapi", None)
            connection.pop("api_key_keybox", None)
            self.session_api_keys.pop(connection_id, None)
        elif api_key:
            try:
                scheme, encoded = protect_local_secret(api_key)
                connection.pop("api_key_dpapi", None)
                connection.pop("api_key_keybox", None)
                connection[f"api_key_{scheme}"] = encoded
                self.session_api_keys.pop(connection_id, None)
            except OSError:
                self.session_api_keys[connection_id] = api_key

    def cli_agent_paths(self) -> dict[str, str]:
        with self.lock:
            raw = self.data.get("cli_agent_paths")
            if not isinstance(raw, dict):
                return {}
            return {
                k: clean(raw.get(k))[:400]
                for k in ("codex", "claude", "agy")
                if clean(raw.get(k))
            }

    def set_cli_agent_paths(self, payload: dict[str, Any]) -> dict[str, str]:
        with self.lock:
            current = dict(self.data.get("cli_agent_paths") or {}) if isinstance(self.data.get("cli_agent_paths"), dict) else {}
            for k in ("codex", "claude", "agy"):
                if k in payload:
                    val = clean(payload.get(k))[:400]
                    if val:
                        current[k] = val
                    else:
                        current.pop(k, None)
            self.data["cli_agent_paths"] = current
            self.persist()
            return dict(current)

    def create(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self.lock:
            connection_id = secrets.token_hex(6)
            connection = {"id": connection_id, "name": payload.get("name") or "新连接"}
            self._write_connection(connection, payload)
            connections = self._stored_connections()
            connections.append(connection)
            self.data["connections"] = connections
            self.data["schema_version"] = 3
            if payload.get("activate", True) or not self._active_connection_id():
                self.data["active_connection_id"] = connection_id
            self.persist()
        return self.snapshot()

    def update(self, connection_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        connection_id = self._connection_id(connection_id)
        if connection_id == self.ENVIRONMENT_ID or connection_id.startswith("preset-"):
            raise ValueError("内置环境变量连接为只读配置")
        with self.lock:
            connection = self._stored_connection(connection_id)
            if not connection:
                raise ValueError("连接配置不存在")
            self._write_connection(connection, payload)
            self.persist()
        return self.snapshot()

    def save(self, payload: dict[str, Any]) -> dict[str, Any]:
        connection_id = clean(payload.get("connection_id")) or self._active_connection_id()
        if connection_id and connection_id != self.ENVIRONMENT_ID and self._stored_connection(connection_id):
            return self.update(connection_id, payload)
        return self.create(payload)

    def activate(self, connection_id: str) -> dict[str, Any]:
        connection_id = self._connection_id(connection_id)
        if connection_id == self.ENVIRONMENT_ID:
            if not self._environment_available():
                raise ValueError("环境变量连接当前不可用")
        elif connection_id.startswith("preset-"):
            if not any(p["id"] == connection_id for p in preset_environment_connections()):
                raise ValueError("内置福利连接不存在")
        elif not self._stored_connection(connection_id):
            raise ValueError("连接配置不存在")
        with self.lock:
            self.data["active_connection_id"] = connection_id
            self.persist()
        return self.snapshot()

    def delete(self, connection_id: str) -> dict[str, Any]:
        connection_id = self._connection_id(connection_id)
        if connection_id == self.ENVIRONMENT_ID or connection_id.startswith("preset-"):
            raise ValueError("内置环境变量连接不能删除")
        with self.lock:
            connections = self._stored_connections()
            if not any(clean(item.get("id")) == connection_id for item in connections):
                raise ValueError("连接配置不存在")
            was_active = clean(self.data.get("active_connection_id")) == connection_id
            self.data["connections"] = [item for item in connections if clean(item.get("id")) != connection_id]
            self.session_api_keys.pop(connection_id, None)
            if was_active:
                self.data["active_connection_id"] = (
                    self.ENVIRONMENT_ID if self._environment_available()
                    else clean(self.data["connections"][0].get("id")) if self.data["connections"]
                    else ""
                )
            self.persist()
        return self.snapshot()

    @staticmethod
    def _snapshot_supports_model(conn_snapshot: dict[str, Any], target_model: str) -> bool:
        target = target_model.strip().lower()
        if not target:
            return False
        for field in ("all_models", "models", "video_models", "chat_models"):
            items = conn_snapshot.get(field) or []
            if any(clean(m).lower() == target for m in items):
                return True
        return False

    def resolve(self, connection_id: object = "", target_model: object = "") -> dict[str, Any]:
        explicit_id = clean(connection_id)
        requested_id = explicit_id or self._active_connection_id()
        model_name = clean(target_model)
        snap = self.snapshot()
        auto_route = snap.get("auto_route_groups", True) is not False
        ready_conns = [c for c in snap["connections"] if c.get("key_configured")]

        chosen_snapshot = next((c for c in ready_conns if c["id"] == requested_id), None)
        if auto_route and model_name:
            chosen_synced = bool(chosen_snapshot and (chosen_snapshot.get("all_models") or chosen_snapshot.get("models")))
            if explicit_id and chosen_snapshot and self._snapshot_supports_model(chosen_snapshot, model_name):
                pass
            elif not chosen_snapshot or (chosen_synced and not self._snapshot_supports_model(chosen_snapshot, model_name)):
                matched = next((c for c in ready_conns if self._snapshot_supports_model(c, model_name)), None)
                if matched:
                    chosen_snapshot = matched

        if not chosen_snapshot and ready_conns and not clean(connection_id):
            chosen_snapshot = ready_conns[0]

        if not chosen_snapshot:
            if not snap["connections"]:
                raise ValueError("请先在右上角「设置 → 连接」中添加小恐龙 API Key")
            raise ValueError("请先为当前连接配置有效的 API Key")

        cid = chosen_snapshot["id"]
        if cid == self.ENVIRONMENT_ID:
            api_key = os.environ.get("KLONG_API_KEY", "").strip()
        elif cid.startswith("preset-"):
            p_hit = next((p for p in preset_environment_connections() if p["id"] == cid), None)
            api_key = str(p_hit["api_key"]) if p_hit else ""
        else:
            stored = self._stored_connection(self._connection_id(cid))
            api_key = self._stored_api_key(stored) if stored else ""
        if not api_key:
            raise ValueError("请先为当前连接填写 API Key")
        return {
            "id": cid,
            "name": str(chosen_snapshot["name"]),
            "api_key": api_key,
            "base_url": str(chosen_snapshot["base_url"]),
            "default_model": str(chosen_snapshot["default_model"]),
            "m2a_protocol": bool(chosen_snapshot.get("m2a_protocol")),
        }

    def api_key(self, connection_id: object = "") -> str:
        try:
            return str(self.resolve(connection_id)["api_key"])
        except ValueError:
            return ""

    def base_url(self, connection_id: object = "") -> str:
        try:
            return str(self.resolve(connection_id)["base_url"])
        except ValueError:
            return DEFAULT_BASE_URL

    def default_model(self, connection_id: object = "") -> str:
        requested_id = clean(connection_id) or self._active_connection_id()
        snapshot = self.snapshot()
        connection = next((item for item in snapshot["connections"] if item["id"] == requested_id), None)
        return str((connection or snapshot["active_connection"])["default_model"])

    def test(self, payload: dict[str, Any]) -> dict[str, Any]:
        connection_id = clean(payload.get("connection_id"))
        current: dict[str, Any] = {}
        if connection_id:
            try:
                current = self.resolve(connection_id)
            except ValueError:
                current = {}
        base_url = validate_base_url(payload.get("base_url") or current.get("base_url") or DEFAULT_BASE_URL)
        api_key = str(payload.get("api_key") or "").strip() or str(current.get("api_key") or "")
        if not api_key:
            raise ValueError("请先填写 API Key")
        environment = os.environ.copy()
        environment["KLONG_API_KEY"] = api_key
        environment["KLONG_BASE_URL"] = base_url
        environment["PYTHONIOENCODING"] = "utf-8"
        environment["PYTHONUTF8"] = "1"
        command = [
            sys.executable,
            str(GENERATE_SCRIPT),
            "--list-models",
            "--base-url", base_url,
            "--connection-id", connection_id or "connection-test",
            "--connection-name", clean(payload.get("name")) or "连接测试",
            "--timeout", "30",
            "--no-progress",
        ]
        try:
            completed = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", errors="replace", env=environment, timeout=35, check=False)
        except subprocess.TimeoutExpired as exc:
            raise ValueError("连接测试超时") from exc
        if completed.returncode != 0:
            message = (completed.stderr or completed.stdout or "连接测试失败").strip()
            raise ValueError(message[-500:])
        try:
            bundle = json.loads(completed.stdout.strip().splitlines()[-1])
        except (ValueError, IndexError) as exc:
            raise ValueError("模型接口返回了无法识别的数据") from exc

        image_models = self._models(bundle.get("models", []), 300)
        video_models = self._models(bundle.get("video_models", []), 200)
        chat_models = self._models(bundle.get("chat_models", []), 300)
        all_models = self._models(bundle.get("all_models", []), 500)
        detected_groups = self._models(bundle.get("detected_groups", []), 20)

        with self.lock:
            now = now_iso()
            if connection_id == self.ENVIRONMENT_ID and self._environment_available():
                self.data["environment_models"] = image_models
                self.data["environment_video_models"] = video_models
                self.data["environment_chat_models"] = chat_models
                self.data["environment_all_models"] = all_models
                self.data["environment_detected_groups"] = detected_groups
                self.data["environment_models_synced_at"] = now
                self.persist()
            elif connection_id.startswith("preset-"):
                self.data[f"preset_cache_{connection_id}"] = {
                    "models": image_models,
                    "video_models": video_models,
                    "chat_models": chat_models,
                    "all_models": all_models,
                    "detected_groups": detected_groups,
                    "models_synced_at": now,
                }
                self.persist()
            elif connection_id:
                connection = self._stored_connection(connection_id)
                if connection:
                    connection["models"] = image_models
                    connection["video_models"] = video_models
                    connection["chat_models"] = chat_models
                    connection["all_models"] = all_models
                    connection["detected_groups"] = detected_groups
                    connection["models_synced_at"] = now
                    self.persist()
        return {
            "ok": True,
            "models": image_models,
            "video_models": video_models,
            "chat_models": chat_models,
            "all_models": all_models,
            "detected_groups": detected_groups,
            "model_count": len(image_models),
            "total_model_count": len(all_models),
        }


class Gallery:
    SORTS = {"created_desc", "created_asc", "name_asc", "name_desc", "size_asc", "size_desc"}

    def __init__(self, output_dir: Path) -> None:
        self.output_dir = output_dir.resolve()
        self.private_dir = self.output_dir / ".klong"
        self.metadata_dir = self.private_dir / "jobs"
        self.refs_dir = self.private_dir / "refs"
        self.projects_path = self.private_dir / "projects.json"
        self.lock = threading.RLock()

    @staticmethod
    def _safe_folder_dir_name(name: str) -> str:
        cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "-", clean(name)).strip(" .-")[:36]
        return cleaned or "新建项目"

    def _load_projects_state(self) -> dict[str, Any]:
        state: dict[str, Any] = {"active_project_id": "default", "folders": [], "starred": []}
        try:
            if self.projects_path.is_file():
                raw = json.loads(self.projects_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    state["active_project_id"] = clean(raw.get("active_project_id")) or "default"
                    if isinstance(raw.get("folders"), list):
                        state["folders"] = [
                            {
                                "id": clean(f.get("id")),
                                "name": clean(f.get("name"))[:36],
                                "dir_name": clean(f.get("dir_name")) or self._safe_folder_dir_name(clean(f.get("name"))),
                                "created_at": clean(f.get("created_at")) or now_iso(),
                                "updated_at": clean(f.get("updated_at")) or now_iso(),
                            }
                            for f in raw["folders"]
                            if isinstance(f, dict) and clean(f.get("id")) and clean(f.get("id")) != "default" and clean(f.get("name"))
                        ]
                    if isinstance(raw.get("starred"), list):
                        state["starred"] = [clean(x) for x in raw["starred"] if clean(x)]
        except (OSError, ValueError):
            pass

        # Auto-discover real subdirectories in output_dir (excluding .klong and uploads)
        self.output_dir.mkdir(parents=True, exist_ok=True)
        known_dirs = {f["dir_name"] for f in state["folders"]}
        changed = False
        for child in sorted(self.output_dir.iterdir()):
            if not child.is_dir() or child.name.startswith(".") or child.name == "uploads":
                continue
            if child.name not in known_dirs:
                digest = hashlib.sha1(child.name.encode("utf-8")).hexdigest()[:10]
                now = now_iso()
                state["folders"].append({
                    "id": f"proj_{digest}",
                    "name": child.name[:36],
                    "dir_name": child.name,
                    "created_at": now,
                    "updated_at": now,
                })
                known_dirs.add(child.name)
                changed = True
        valid_ids = {f["id"] for f in state["folders"]}
        if state["active_project_id"] != "default" and state["active_project_id"] not in valid_ids:
            state["active_project_id"] = "default"
            changed = True
        if changed:
            self._save_projects_state(state)
        return state

    def _save_projects_state(self, state: dict[str, Any]) -> None:
        self.private_dir.mkdir(parents=True, exist_ok=True)
        tmp = self.projects_path.with_name(f".{self.projects_path.name}.{secrets.token_hex(4)}.tmp")
        tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
        try:
            tmp.replace(self.projects_path)
        finally:
            tmp.unlink(missing_ok=True)

    def active_project_id(self) -> str:
        with self.lock:
            return self._load_projects_state()["active_project_id"]

    def project_output_dir(self, project_id: str | None = None) -> Path:
        with self.lock:
            state = self._load_projects_state()
            pid = clean(project_id) or state["active_project_id"] or "default"
            if pid == "default":
                self.output_dir.mkdir(parents=True, exist_ok=True)
                return self.output_dir
            hit = next((f for f in state["folders"] if f["id"] == pid), None)
            if not hit:
                self.output_dir.mkdir(parents=True, exist_ok=True)
                return self.output_dir
            target = (self.output_dir / hit["dir_name"]).resolve()
            if self.output_dir not in target.parents:
                return self.output_dir
            target.mkdir(parents=True, exist_ok=True)
            return target

    def projects_snapshot(self) -> dict[str, Any]:
        with self.lock:
            state = self._load_projects_state()
            records = self._active_records("", "all", "all", False)
            counts: dict[str, list[int]] = {}
            for rec in records:
                pid = rec.get("project_id") or "default"
                pair = counts.setdefault(pid, [0, 0])
                if rec.get("media_type") == "video":
                    pair[1] += 1
                else:
                    pair[0] += 1
            def_c = counts.get("default", [0, 0])
            sorted_folders = sorted(state["folders"], key=lambda f: f.get("updated_at", ""), reverse=True)
            items = [{
                "id": "default",
                "name": "默认项目",
                "created_at": "",
                "updated_at": "",
                "image_count": def_c[0],
                "video_count": def_c[1],
            }]
            for f in sorted_folders:
                fc = counts.get(f["id"], [0, 0])
                items.append({
                    "id": f["id"],
                    "name": f["name"],
                    "created_at": f["created_at"],
                    "updated_at": f["updated_at"],
                    "image_count": fc[0],
                    "video_count": fc[1],
                })
            return {"active_project_id": state["active_project_id"], "items": items}

    def mutate_projects(self, payload: dict[str, Any]) -> dict[str, Any]:
        action = clean(payload.get("action"))
        with self.lock:
            state = self._load_projects_state()
            if action == "create":
                name = clean(payload.get("name"))[:36]
                if not name:
                    raise ValueError("请输入文件夹名称")
                base_dir = self._safe_folder_dir_name(name)
                dir_name = base_dir
                seq = 2
                existing_dirs = {f["dir_name"] for f in state["folders"]}
                while dir_name in existing_dirs or dir_name == "uploads":
                    dir_name = f"{base_dir}-{seq}"
                    seq += 1
                (self.output_dir / dir_name).mkdir(parents=True, exist_ok=True)
                now = now_iso()
                created = {
                    "id": f"proj_{secrets.token_hex(5)}",
                    "name": name,
                    "dir_name": dir_name,
                    "created_at": now,
                    "updated_at": now,
                }
                state["folders"].insert(0, created)
                state["active_project_id"] = created["id"]
                self._save_projects_state(state)
                return {**self.projects_snapshot(), "created": created}
            if action == "select":
                target_id = clean(payload.get("id")) or "default"
                if target_id != "default" and not any(f["id"] == target_id for f in state["folders"]):
                    raise ValueError("项目文件夹不存在")
                state["active_project_id"] = target_id
                self._save_projects_state(state)
                return self.projects_snapshot()
            if action == "rename":
                target_id = clean(payload.get("id"))
                name = clean(payload.get("name"))[:36]
                if not target_id or target_id == "default":
                    raise ValueError("默认项目不可重命名")
                if not name:
                    raise ValueError("文件夹名称不能为空")
                hit = next((f for f in state["folders"] if f["id"] == target_id), None)
                if not hit:
                    raise ValueError("项目文件夹不存在")
                hit["name"] = name
                hit["updated_at"] = now_iso()
                self._save_projects_state(state)
                return self.projects_snapshot()
            if action == "delete":
                target_id = clean(payload.get("id"))
                if not target_id or target_id == "default":
                    raise ValueError("默认项目不可移除")
                hit = next((f for f in state["folders"] if f["id"] == target_id), None)
                if hit:
                    sub = (self.output_dir / hit["dir_name"]).resolve()
                    if sub.is_dir() and self.output_dir in sub.parents:
                        for item in list(sub.iterdir()):
                            if item.is_file():
                                dest = self.output_dir / item.name
                                if dest.exists():
                                    dest = self.output_dir / f"{item.stem}-{secrets.token_hex(2)}{item.suffix}"
                                try:
                                    item.rename(dest)
                                except OSError:
                                    pass
                        try:
                            sub.rmdir()
                        except OSError:
                            pass
                state["folders"] = [f for f in state["folders"] if f["id"] != target_id]
                if state["active_project_id"] == target_id:
                    state["active_project_id"] = "default"
                self._save_projects_state(state)
                return self.projects_snapshot()
            raise ValueError(f"不支持的项目文件夹操作：{action}")

    def image_id(self, path: Path) -> str:
        relative = path.resolve().relative_to(self.output_dir).as_posix()
        return base64.urlsafe_b64encode(relative.encode("utf-8")).decode("ascii").rstrip("=")

    def persist_reference_inputs(self, data_urls: list[str], asset_paths: list[str]) -> list[str]:
        saved: list[str] = []
        blobs: list[bytes] = []
        for raw_url in data_urls[:MAX_INPUT_IMAGES]:
            if "," not in raw_url:
                continue
            _, encoded = raw_url.split(",", 1)
            try:
                content = base64.b64decode(encoded, validate=True)
                if content and len(content) <= MAX_INPUT_BYTES:
                    blobs.append(content)
            except (binascii.Error, ValueError):
                continue
        for ap in asset_paths[:MAX_INPUT_IMAGES]:
            try:
                p = Path(ap).resolve()
                if p.is_file() and p.stat().st_size <= MAX_INPUT_BYTES:
                    blobs.append(p.read_bytes())
            except OSError:
                continue
        if not blobs:
            return saved
        self.refs_dir.mkdir(parents=True, exist_ok=True)
        for content in blobs[:MAX_INPUT_IMAGES]:
            try:
                mime = image_mime(content)
            except ValueError:
                continue
            ext = ".png" if mime == "image/png" else ".webp" if mime == "image/webp" else ".jpg"
            digest = hashlib.sha256(content).hexdigest()[:20]
            fname = f"ref-{digest}{ext}"
            target = self.refs_dir / fname
            if not target.is_file():
                try:
                    target.write_bytes(content)
                except OSError:
                    continue
            saved.append(fname)
        return saved

    def hydrate_references(self, raw_files: object) -> list[dict[str, str]]:
        if not isinstance(raw_files, list):
            return []
        out: list[dict[str, str]] = []
        for raw_fn in raw_files:
            fname = clean(raw_fn)
            if not re.fullmatch(r"ref-[0-9a-f]{12,40}\.(?:png|jpg|jpeg|webp)", fname):
                continue
            if (self.refs_dir / fname).is_file():
                rid = f"ref_{fname}"
                out.append({
                    "id": rid,
                    "name": f"参考图 {len(out) + 1}",
                    "url": f"/api/gallery/image?id={rid}",
                })
        return out

    def resolve_image(self, image_id: str) -> Path:
        if image_id.startswith("ref_"):
            fname = image_id[4:]
            if not re.fullmatch(r"ref-[0-9a-f]{12,40}\.(?:png|jpg|jpeg|webp)", fname):
                raise ValueError("invalid reference id")
            ref_target = (self.refs_dir / fname).resolve()
            if ref_target.parent != self.refs_dir.resolve() or not ref_target.is_file():
                raise ValueError("reference media not found")
            return ref_target
        try:
            padding = "=" * (-len(image_id) % 4)
            relative_text = base64.urlsafe_b64decode(image_id + padding).decode("utf-8")
            relative = PurePosixPath(relative_text)
        except (ValueError, UnicodeDecodeError) as exc:
            raise ValueError("invalid media id") from exc
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError("invalid media path")
        target = (self.output_dir / Path(*relative.parts)).resolve()
        if (
            self.output_dir not in target.parents
            or self.private_dir == target
            or self.private_dir in target.parents
            or target.suffix.lower() not in MEDIA_EXTENSIONS
            or not target.is_file()
        ):
            raise ValueError("media not found")
        return target

    def _metadata(self) -> dict[str, dict[str, Any]]:
        mapped: dict[str, dict[str, Any]] = {}
        if not self.metadata_dir.is_dir():
            return mapped
        manifests = sorted(self.metadata_dir.glob("*.json"), key=lambda path: path.stat().st_mtime, reverse=True)
        for manifest in manifests:
            try:
                data = json.loads(manifest.read_text(encoding="utf-8"))
                for image in data.get("images", []):
                    relative = clean(image.get("path"))
                    if relative and relative not in mapped:
                        mapped[relative] = {**data, **image, "media_type": "image"}
                for video in data.get("videos", []):
                    relative = clean(video.get("path"))
                    if relative and relative not in mapped:
                        mapped[relative] = {**data, **video, "media_type": "video"}
            except (OSError, ValueError, AttributeError):
                continue
        return mapped

    def _active_records(self, keyword: str = "", media_type: str = "all", project_id: str = "all", starred_only: bool = False) -> list[dict[str, Any]]:
        keyword = clean(keyword)[:200].casefold()
        media_filter = clean(media_type).lower() or "all"
        project_filter = clean(project_id) or "all"
        self.output_dir.mkdir(parents=True, exist_ok=True)
        state = self._load_projects_state()
        dir_to_proj = {f["dir_name"]: f["id"] for f in state["folders"]}
        starred_set = set(state["starred"])
        metadata = self._metadata()
        records = []
        for path in self.output_dir.rglob("*"):
            suffix = path.suffix.lower()
            if not path.is_file() or suffix not in MEDIA_EXTENSIONS or self.private_dir in path.parents:
                continue
            item_kind = "video" if suffix in VIDEO_EXTENSIONS else "image"
            if media_filter in {"image", "video"} and item_kind != media_filter:
                continue
            try:
                stat = path.stat()
                relative = path.relative_to(self.output_dir).as_posix()
            except OSError:
                continue
            parts = relative.split("/")
            item_proj = dir_to_proj.get(parts[0], "default") if len(parts) > 1 else "default"
            media_id = self.image_id(path)
            is_starred = (relative in starred_set) or (media_id in starred_set)
            if starred_only and not is_starred:
                continue
            if project_filter != "all" and item_proj != project_filter:
                continue
            detail = metadata.get(relative, {})
            haystack = " ".join((path.name, clean(detail.get("prompt")), clean(detail.get("model")))).casefold()
            if keyword and keyword not in haystack:
                continue
            records.append({
                "id": media_id,
                "media_type": item_kind,
                "project_id": item_proj,
                "starred": is_starred,
                "name": path.name,
                "relative_path": relative,
                "bytes": stat.st_size,
                "created_at": datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(),
                "url": f"/api/gallery/image?id={media_id}",
                "remote_url": clean(detail.get("remote_url")),
                "prompt": clean_multiline(detail.get("prompt")),
                "model": clean(detail.get("model")),
                "protocol": clean(detail.get("protocol")),
                "mode": clean(detail.get("mode")),
                "size": clean(detail.get("size") or detail.get("resolution")),
                "resolution": clean(detail.get("resolution")),
                "aspect_ratio": clean(detail.get("aspect_ratio")),
                "seconds": detail.get("seconds"),
                "connection_id": clean(detail.get("connection_id")),
                "connection_name": clean(detail.get("connection_name")),
                "width": detail.get("width"),
                "height": detail.get("height"),
                "duration_seconds": detail.get("duration_seconds"),
                "job_id": clean(detail.get("job_id")),
                "submitted_aspect_ratio": clean(detail.get("submitted_aspect_ratio") or detail.get("aspect_ratio")),
                "submitted_image_size": clean(detail.get("submitted_image_size") or detail.get("image_size")),
                "references": self.hydrate_references(detail.get("reference_files")),
                "_path": path,
                "_sort_time": stat.st_mtime,
            })
        return records

    def recent_assets(self, media_type: str = "all", limit: int = 8) -> list[dict[str, Any]]:
        with self.lock:
            records = self._active_records("", media_type)
            self._sort_records(records, "created_desc")
            return [self._public(r) for r in records[:max(1, min(30, limit))]]

    def save_uploaded_image(self, data_url: str, filename: str = "", project_id: str = "") -> dict[str, Any]:
        raw = str(data_url or "").strip()
        if "," not in raw:
            raise ValueError("invalid image data URL")
        header, encoded = raw.split(",", 1)
        matched = re.fullmatch(r"data:(image/(?:png|jpeg|webp));base64", header, re.IGNORECASE)
        if not matched:
            raise ValueError("uploaded image must be PNG, JPEG, or WebP")
        expected_mime = matched.group(1).lower()
        try:
            content = base64.b64decode(encoded, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("corrupted base64 image payload") from exc
        if not content or len(content) > MAX_INPUT_BYTES:
            raise ValueError("uploaded image must be non-empty and not exceed 30 MiB")
        actual_mime = image_mime(content)
        if actual_mime != expected_mime:
            raise ValueError("uploaded image content does not match MIME header")
        ext = ".png" if actual_mime == "image/png" else ".webp" if actual_mime == "image/webp" else ".jpg"
        raw_stem = Path(clean(filename) or "reference").stem
        safe_stem = re.sub(r"[^A-Za-z0-9._\u4e00-\u9fff-]+", "-", raw_stem).strip("-")[:48] or "reference"
        eff_proj = clean(project_id) or self.active_project_id() or "default"
        upload_dir = self.project_output_dir(eff_proj) if eff_proj != "default" else (self.output_dir / "uploads")
        upload_dir.mkdir(parents=True, exist_ok=True)
        target = upload_dir / f"{safe_stem}-{secrets.token_hex(4)}{ext}"
        target.write_bytes(content)
        stat = target.stat()
        media_id = self.image_id(target)
        return {
            "id": media_id,
            "media_type": "image",
            "project_id": eff_proj,
            "starred": False,
            "name": target.name,
            "relative_path": target.relative_to(self.output_dir).as_posix(),
            "bytes": stat.st_size,
            "created_at": datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(),
            "url": f"/api/gallery/image?id={media_id}",
        }

    def get_asset(self, asset_id: str) -> dict[str, Any] | None:
        with self.lock:
            try:
                target = self.resolve_image(asset_id)
                relative = target.relative_to(self.output_dir).as_posix()
                detail = self._metadata().get(relative, {})
                return {
                    "id": asset_id,
                    "media_type": "video" if target.suffix.lower() in VIDEO_EXTENSIONS else "image",
                    "path": target,
                    "relative_path": relative,
                    "remote_url": clean(detail.get("remote_url")),
                    "prompt": clean_multiline(detail.get("prompt")),
                    "model": clean(detail.get("model")),
                }
            except (OSError, ValueError):
                return None

    def storage_stats(self) -> dict[str, int]:
        self.output_dir.mkdir(parents=True, exist_ok=True)
        image_count = 0
        video_count = 0
        total_bytes = 0
        for path in self.output_dir.rglob("*"):
            suffix = path.suffix.lower()
            if not path.is_file() or suffix not in MEDIA_EXTENSIONS or self.private_dir in path.parents:
                continue
            try:
                total_bytes += path.stat().st_size
                if suffix in VIDEO_EXTENSIONS:
                    video_count += 1
                else:
                    image_count += 1
            except OSError:
                continue
        return {
            "image_count": image_count + video_count,
            "photo_count": image_count,
            "video_count": video_count,
            "total_bytes": total_bytes,
        }

    @staticmethod
    def _sort_records(records: list[dict[str, Any]], sort: str) -> None:
        if sort.startswith("name_"):
            key = lambda item: (item["name"].casefold(), item["id"])
        elif sort.startswith("size_"):
            key = lambda item: (item["bytes"], item["name"].casefold())
        else:
            key = lambda item: (item["_sort_time"], item["name"].casefold())
        records.sort(key=key, reverse=sort.endswith("_desc"))

    @staticmethod
    def _public(record: dict[str, Any]) -> dict[str, Any]:
        return {key: value for key, value in record.items() if not key.startswith("_")}

    def page(
        self,
        offset: int,
        limit: int,
        keyword: str = "",
        sort: str = "created_desc",
        media_type: str = "all",
        project_id: str = "all",
        starred_only: bool = False,
    ) -> dict[str, Any]:
        if offset < 0 or not 1 <= limit <= 80:
            raise ValueError("offset must be non-negative and limit must be 1-80")
        sort = clean(sort) or "created_desc"
        if sort not in self.SORTS:
            raise ValueError("invalid gallery sort")
        with self.lock:
            records = self._active_records(keyword, media_type, project_id, starred_only)
            self._sort_records(records, sort)
            total = len(records)
            if total and offset >= total:
                offset = ((total - 1) // limit) * limit
            items = [self._public(item) for item in records[offset:offset + limit]]
            page = offset // limit + 1
            page_count = max(1, (total + limit - 1) // limit)
            return {
                "items": items,
                "total": total,
                "offset": offset,
                "limit": limit,
                "page": page,
                "page_count": page_count,
                "has_previous": page > 1,
                "has_more": offset + len(items) < total,
                "sort": sort,
                "media_type": media_type,
            }

    def _selection(self, payload: dict[str, Any]) -> list[dict[str, Any]]:
        scope = clean(payload.get("scope")) or "ids"
        if scope not in {"ids", "query"}:
            raise ValueError("invalid gallery selection scope")
        media_type = clean(payload.get("media_type")) or "all"
        records = self._active_records(clean(payload.get("keyword")) if scope == "query" else "", media_type if scope == "query" else "all")
        by_id = {item["id"]: item for item in records}
        raw_excluded = payload.get("exclude_ids", [])
        raw_ids = payload.get("ids", [])
        if not isinstance(raw_excluded, list) or not isinstance(raw_ids, list):
            raise ValueError("gallery ids must be arrays")
        excluded = {clean(value) for value in raw_excluded if clean(value)}
        if scope == "query":
            selected = [item for item in records if item["id"] not in excluded]
        else:
            ids = [clean(value) for value in raw_ids if clean(value)]
            selected = [by_id[image_id] for image_id in dict.fromkeys(ids) if image_id in by_id]
        if not selected:
            raise ValueError("no gallery items selected")
        if len(selected) > MAX_GALLERY_BATCH:
            raise ValueError(f"gallery action is limited to {MAX_GALLERY_BATCH} items")
        return selected

    def action(self, payload: dict[str, Any]) -> dict[str, Any]:
        action = clean(payload.get("action"))
        with self.lock:
            if action == "star":
                records = self._selection(payload)
                state = self._load_projects_state()
                starred_set = set(state["starred"])
                next_star = (not records[0].get("starred")) if payload.get("starred") is None else bool(payload.get("starred"))
                for rec in records:
                    rel = rec["relative_path"]
                    mid = rec["id"]
                    if next_star:
                        starred_set.add(rel)
                    else:
                        starred_set.discard(rel)
                        starred_set.discard(mid)
                state["starred"] = sorted(starred_set)
                self._save_projects_state(state)
                return {"action": "star", "affected": len(records), "starred": next_star}
            if action == "move_project":
                target_proj = clean(payload.get("project_id")) or "default"
                dest_dir = self.project_output_dir(target_proj)
                records = self._selection(payload)
                affected = 0
                for rec in records:
                    src_path: Path = rec["_path"]
                    dest_path = dest_dir / src_path.name
                    if dest_path.resolve() == src_path.resolve():
                        continue
                    if dest_path.exists():
                        dest_path = dest_dir / f"{src_path.stem}-{secrets.token_hex(2)}{src_path.suffix}"
                    try:
                        src_path.rename(dest_path)
                        affected += 1
                    except OSError:
                        pass
                return {"action": "move_project", "affected": affected, "project_id": target_proj}
            if action != "delete":
                raise ValueError("invalid gallery action")
            records = self._selection(payload)
            affected = 0
            failures = []
            for record in records:
                try:
                    record["_path"].unlink()
                    affected += 1
                except OSError as exc:
                    failures.append({"id": record["id"], "error": str(exc)[:200]})
            return {"action": action, "affected": affected, "failed": len(failures), "failures": failures}

    def archive(self, payload: dict[str, Any]) -> tuple[Path, int]:
        with self.lock:
            records = self._selection(payload)
            self.private_dir.mkdir(parents=True, exist_ok=True)
            handle = tempfile.NamedTemporaryFile(
                prefix="gallery-archive-",
                suffix=".zip",
                dir=self.private_dir,
                delete=False,
            )
            archive_path = Path(handle.name)
            handle.close()
            names: set[str] = set()
            try:
                with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
                    for record in records:
                        candidate = PurePosixPath(record["relative_path"] or record["name"]).as_posix().lstrip("/")
                        if not candidate or ".." in PurePosixPath(candidate).parts:
                            candidate = record["name"]
                        arcname = candidate
                        sequence = 2
                        while arcname.casefold() in names:
                            path = PurePosixPath(candidate)
                            arcname = (path.parent / f"{path.stem}-{sequence}{path.suffix}").as_posix()
                            sequence += 1
                        names.add(arcname.casefold())
                        archive.write(record["_path"], arcname)
                return archive_path, len(records)
            except Exception:
                archive_path.unlink(missing_ok=True)
                raise

    def _decorate_media_list(self, raw_items: object) -> list[dict[str, Any]]:
        decorated_items: list[dict[str, Any]] = []
        if not isinstance(raw_items, list):
            return decorated_items
        for raw_item in raw_items:
            if not isinstance(raw_item, dict):
                continue
            item = dict(raw_item)
            try:
                path = Path(str(item.get("output"))).resolve()
                path.relative_to(self.output_dir)
                media_id = self.image_id(path)
            except (OSError, ValueError):
                decorated_items.append(item)
                continue
            item.update(id=media_id, url=f"/api/gallery/image?id={media_id}")
            decorated_items.append(item)
        return decorated_items

    def record_job(self, job: dict[str, Any], payload: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
        decorated = dict(result)
        refs = self.hydrate_references(job.get("reference_files") or payload.get("reference_files"))
        imgs = self._decorate_media_list(result.get("images", []))
        if refs:
            for it in imgs:
                it.setdefault("references", refs)
                it.setdefault("reference_count", len(refs))
        decorated["images"] = imgs
        decorated["videos"] = self._decorate_media_list(result.get("videos", []))
        with self.lock:
            record_generation_manifest(self.output_dir, job, payload, result)
        return decorated

    def _restore_manifest_media(self, raw_items: object, allowed_extensions: set[str]) -> list[dict[str, Any]]:
        restored: list[dict[str, Any]] = []
        if not isinstance(raw_items, list):
            return restored
        for raw_item in raw_items:
            if not isinstance(raw_item, dict):
                continue
            entry = dict(raw_item)
            relative = clean(entry.pop("path", ""))
            try:
                path = (self.output_dir / Path(*PurePosixPath(relative).parts)).resolve()
                if (
                    self.output_dir not in path.parents
                    or self.private_dir in path.parents
                    or path.suffix.lower() not in allowed_extensions
                    or not path.is_file()
                ):
                    raise ValueError("media not found")
                media_id = self.image_id(path)
                entry.update(output=str(path), id=media_id, url=f"/api/gallery/image?id={media_id}")
            except (OSError, ValueError):
                entry["output"] = str(self.output_dir / Path(*PurePosixPath(relative).parts)) if relative else ""
            restored.append(entry)
        return restored

    def _job_from_manifest(self, data: dict[str, Any]) -> dict[str, Any] | None:
        job_id = clean(data.get("job_id"))
        if not job_id:
            return None
        media_type = clean(data.get("media_type")) or ("video" if data.get("videos") else "image")
        images = self._restore_manifest_media(data.get("images", []), IMAGE_EXTENSIONS)
        videos = self._restore_manifest_media(data.get("videos", []), VIDEO_EXTENSIONS)
        refs = self.hydrate_references(data.get("reference_files"))
        if refs:
            for it in images:
                it.setdefault("references", refs)
                it.setdefault("reference_count", len(refs))
        duration = data.get("duration_seconds")
        if duration is None:
            try:
                started = datetime.fromisoformat(str(data.get("started_at") or data.get("created_at")))
                completed = datetime.fromisoformat(str(data.get("completed_at")))
                duration = round(max(0.0, (completed - started).total_seconds()), 3)
            except (TypeError, ValueError):
                duration = 0
        default_count = len(videos) if media_type == "video" else len(images)
        result = {
            "media_type": media_type,
            "protocol": clean(data.get("protocol")),
            "mode": clean(data.get("mode")),
            "model": clean(data.get("model")),
            "remote_task_id": clean(data.get("remote_task_id")),
            "requested": int(data.get("requested", data.get("count", max(1, default_count))) or 1),
            "succeeded": int(data.get("succeeded", default_count) or 0),
            "failed": int(data.get("failed", 0) or 0),
            "duration_seconds": duration,
            "images": images,
            "videos": videos,
            "failures": data.get("failures", []),
            "batches": data.get("batches", []),
            "current_batch": data.get("current_batch"),
        }
        return {
            "id": job_id,
            "media_type": media_type,
            "name": clean(data.get("name")) or f"历史任务 {job_id[:6]}",
            "status": clean(data.get("status")) or "completed",
            "created_at": data.get("created_at", ""),
            "updated_at": data.get("updated_at") or data.get("completed_at") or data.get("created_at", ""),
            "started_at": data.get("started_at", ""),
            "completed_at": data.get("completed_at", ""),
            "prompt": clean_multiline(data.get("prompt")),
            "model": clean(data.get("model")),
            "connection_id": clean(data.get("connection_id")),
            "connection_name": clean(data.get("connection_name")),
            "protocol": clean(data.get("protocol")),
            "size": clean(data.get("size")),
            "aspect_ratio": clean(data.get("aspect_ratio")),
            "image_size": clean(data.get("image_size")).upper(),
            "submitted_aspect_ratio": clean(data.get("submitted_aspect_ratio") or data.get("aspect_ratio")),
            "submitted_image_size": clean(data.get("submitted_image_size") or data.get("image_size")).upper(),
            "reference_files": [clean(x) for x in (data.get("reference_files") or []) if clean(x)],
            "references": refs,
            "reference_count": len(refs),
            "resolution": clean(data.get("resolution")),
            "seconds": int(data.get("seconds") or 0),
            "remote_task_id": clean(data.get("remote_task_id")),
            "count": int(data.get("count", max(1, default_count)) or 1),
            "concurrency": int(data.get("concurrency", 1) or 1),
            "progress": [str(line) for line in data.get("progress", [])][-80:],
            "result": result,
            "error": clean_multiline(data.get("error"))[:1000],
        }

    def historical_jobs(self) -> list[dict[str, Any]]:
        if not self.metadata_dir.is_dir():
            return []
        jobs = []
        with self.lock:
            manifests = list(self.metadata_dir.glob("*.json"))
            manifests.sort(key=lambda path: path.stat().st_mtime, reverse=True)
            for manifest in manifests:
                try:
                    data = json.loads(manifest.read_text(encoding="utf-8"))
                    if data.get("history_hidden") is True:
                        continue
                    job = self._job_from_manifest(data)
                    if job:
                        jobs.append(job)
                except (OSError, ValueError, TypeError, AttributeError):
                    continue
        return jobs

    def historical_job(self, job_id: str) -> dict[str, Any] | None:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", job_id):
            return None
        target = self.metadata_dir / f"{job_id}.json"
        try:
            with self.lock:
                data = json.loads(target.read_text(encoding="utf-8"))
            if data.get("history_hidden") is True:
                return None
            return self._job_from_manifest(data)
        except (OSError, ValueError, TypeError, AttributeError):
            return None

    def hide_job_history(self, job_id: str) -> bool:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", job_id):
            raise ValueError("invalid job id")
        target = self.metadata_dir / f"{job_id}.json"
        with self.lock:
            try:
                data = json.loads(target.read_text(encoding="utf-8"))
            except FileNotFoundError:
                return False
            if not isinstance(data, dict):
                raise ValueError("invalid job manifest")
            if data.get("history_hidden") is True:
                return True
            data["history_hidden"] = True
            temporary = target.with_name(f".{target.name}.{secrets.token_hex(4)}.tmp")
            temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            try:
                temporary.replace(target)
            finally:
                temporary.unlink(missing_ok=True)
        return True


def derive_smart_job_title(prompt: object, custom_filename: object = "", media_type: str = "image") -> str:
    raw_name = clean(custom_filename)
    generic_names = {"generated", "video", "image", "output", "agent-image", "agent-video", "创作任务", "视频任务", "未命名任务"}
    is_auto_slug = bool(re.match(r"^(generated|video|image|output|agent-image|agent-video)(?:[-_][A-Za-z0-9_-]+)+$", raw_name, re.IGNORECASE))
    if raw_name and raw_name.lower() not in generic_names and not is_auto_slug and not re.match(r"^(创作任务|视频任务|历史任务)\s+[A-Za-z0-9_-]+$", raw_name):
        return raw_name[:48]
    txt = str(prompt or "").strip()
    txt = re.sub(r"(<Picture\s*\d+>|@图\d+|\*\*|`)", " ", txt, flags=re.IGNORECASE)
    txt = re.sub(r"^(请帮我|帮我|请|麻烦)?(生成|画|制作|创作|渲染|做)(一张|一幅|一个|一段|一组|只|个)?", "", txt).strip()
    first_clause = re.split(r"[\r\n，,。！？!?;；:：—|]+", txt)[0].strip()
    first_clause = re.sub(r"\s+", " ", first_clause)
    if first_clause:
        return (first_clause[:18] + "…") if len(first_clause) > 19 else first_clause
    return "首帧生视频" if media_type == "video" else "参考图创作"


class Jobs:
    def __init__(self, gallery: Gallery, settings: Settings) -> None:
        self.gallery = gallery
        self.output_dir = gallery.output_dir
        self.settings = settings
        self.lock = threading.RLock()
        self.jobs: dict[str, dict[str, Any]] = {}

    def has_active_jobs(self) -> bool:
        with self.lock:
            return any(job.get("status") in {"queued", "running"} for job in self.jobs.values())

    def cli_agent_paths(self) -> dict[str, str]:
        with self.lock:
            raw = self.data.get("cli_agent_paths")
            if not isinstance(raw, dict):
                return {}
            return {
                k: clean(raw.get(k))[:400]
                for k in ("codex", "claude", "agy")
                if clean(raw.get(k))
            }

    def set_cli_agent_paths(self, payload: dict[str, Any]) -> dict[str, str]:
        with self.lock:
            current = dict(self.data.get("cli_agent_paths") or {}) if isinstance(self.data.get("cli_agent_paths"), dict) else {}
            for k in ("codex", "claude", "agy"):
                if k in payload:
                    val = clean(payload.get(k))[:400]
                    if val:
                        current[k] = val
                    else:
                        current.pop(k, None)
            self.data["cli_agent_paths"] = current
            self.persist()
            return dict(current)

    def create(self, payload: dict[str, Any]) -> dict[str, Any]:
        requested_media_type = clean(payload.get("media_type")).lower()
        model = clean(payload.get("model"))
        if not model:
            model = "seedance2.5" if requested_media_type == "video" else "gpt-image-2"

        info = resolve_model_info(model) or {}
        media_type = requested_media_type if requested_media_type in {"image", "video"} else ("video" if info.get("kind") == "video" else "image")
        prompt = clean_multiline(payload.get("prompt"))
        grok_ref_mode = clean(payload.get("grok_ref_mode")).lower() or "auto"
        ordered_img_count = len(payload.get("ordered_reference_images") or []) if isinstance(payload.get("ordered_reference_images"), list) else 0
        legacy_img_count = len(payload.get("reference_images") or []) + len(payload.get("reference_asset_ids") or [])
        has_single_grok_ref = (
            media_type == "video"
            and model.lower() == "grok-imagine-video-1.5"
            and grok_ref_mode != "reference"
            and not clean(payload.get("last_frame"))
            and not clean(payload.get("last_frame_asset_id"))
            and (ordered_img_count if ordered_img_count > 0 else legacy_img_count) == 1
        )
        if (not prompt and not has_single_grok_ref) or len(prompt) > 100_000:
            raise ValueError("prompt is required and must not exceed 100,000 characters")
        connection = self.settings.resolve(payload.get("connection_id"), target_model=model)

        if media_type == "video":
            return self._create_video_job(payload, prompt, model, connection)
        return self._create_image_job(payload, prompt, model, connection, info)

    def _create_video_job(
        self,
        payload: dict[str, Any],
        prompt: str,
        model: str,
        connection: dict[str, Any],
    ) -> dict[str, Any]:
        spec = video_model_spec(model)
        allowed_res = [str(r).lower() for r in (spec.get("resolutions") or ["720p"])]
        resolution = clean(payload.get("resolution")).lower() or allowed_res[0]
        if resolution not in allowed_res:
            if resolution == "720p" and "768p" in allowed_res:
                resolution = "768p"
            elif resolution == "1080p" and "1088p" in allowed_res:
                resolution = "1088p"
            elif "720p" in allowed_res:
                resolution = "720p"
            elif "1080p" in allowed_res:
                resolution = "1080p"
            else:
                resolution = allowed_res[0]
        allowed_ratios = list(spec.get("ratios") or ["16:9"])
        aspect_ratio = clean(payload.get("aspect_ratio")) or allowed_ratios[0]
        if aspect_ratio not in allowed_ratios:
            aspect_ratio = allowed_ratios[0]
        min_s = int(spec.get("min_seconds") or 1)
        max_s = int(spec.get("max_seconds") or 30)
        def_s = int(spec.get("default_seconds") or 5)
        seconds = max(min_s, min(max_s, int(payload.get("seconds") or def_s)))
        task_mode = clean(payload.get("task_mode")).lower() or "generate"
        if task_mode not in {"generate", "edit", "extend"} or not model.lower().startswith("seedance"):
            task_mode = "generate"
        grok_ref_mode = clean(payload.get("grok_ref_mode")).lower() or "auto"
        if grok_ref_mode not in {"auto", "first_frame", "reference"}:
            grok_ref_mode = "auto"

        seed_val: int | None = None
        raw_seed = payload.get("seed")
        if raw_seed is not None and str(raw_seed).strip() != "":
            try:
                parsed_seed = int(str(raw_seed).strip())
                if 0 <= parsed_seed <= 2147483647:
                    seed_val = parsed_seed
            except (TypeError, ValueError):
                pass

        last_frame_url = ""
        raw_last = str(payload.get("last_frame") or "").strip()
        if raw_last.lower().startswith(("https://", "http://", "data:image/")):
            last_frame_url = raw_last
        elif clean(payload.get("last_frame_asset_id")):
            lf_asset = self.gallery.get_asset(clean(payload.get("last_frame_asset_id")))
            if lf_asset and lf_asset["media_type"] == "image":
                if lf_asset["path"].is_file():
                    last_frame_url = str(lf_asset["path"])
                elif lf_asset.get("remote_url"):
                    last_frame_url = lf_asset["remote_url"]

        max_imgs = max(1, int(spec.get("max_reference_images", 14) or 14))
        reference_urls: list[str] = []
        ordered_ref_imgs = payload.get("ordered_reference_images")
        if isinstance(ordered_ref_imgs, list) and ordered_ref_imgs:
            for entry in ordered_ref_imgs[:max_imgs]:
                if not isinstance(entry, dict):
                    continue
                kind_tag = clean(entry.get("kind")).lower()
                raw_val = str(entry.get("value") or "").strip()
                if not raw_val:
                    continue
                if kind_tag == "asset":
                    asset = self.gallery.get_asset(clean(raw_val))
                    if not asset or asset["media_type"] != "image":
                        continue
                    if asset["path"].is_file():
                        reference_urls.append(str(asset["path"]))
                    elif asset.get("remote_url"):
                        reference_urls.append(asset["remote_url"])
                elif raw_val.lower().startswith(("https://", "http://", "data:image/")):
                    reference_urls.append(raw_val)
        else:
            raw_refs = payload.get("reference_images") or []
            if isinstance(raw_refs, list):
                for item in raw_refs[:max_imgs]:
                    val = str(item or "").strip()
                    if val.lower().startswith(("https://", "http://", "data:image/")):
                        reference_urls.append(val)

            ref_asset_ids = payload.get("reference_asset_ids") or []
            if isinstance(ref_asset_ids, list):
                for asset_id in ref_asset_ids[:max_imgs]:
                    if len(reference_urls) >= max_imgs:
                        break
                    asset = self.gallery.get_asset(clean(asset_id))
                    if not asset or asset["media_type"] != "image":
                        continue
                    if asset["path"].is_file():
                        reference_urls.append(str(asset["path"]))
                    elif asset.get("remote_url"):
                        reference_urls.append(asset["remote_url"])

        max_vids = int(spec.get("max_reference_videos", 0) or 0)
        reference_videos: list[str] = []
        ordered_ref_vids = payload.get("ordered_reference_videos")
        if isinstance(ordered_ref_vids, list) and ordered_ref_vids:
            if not spec.get("supports_reference_videos"):
                raise ValueError(f"模型 {model} 不支持参考视频（请改用 Seedance 系列、wan-3.0 或 magi2）")
            for entry in ordered_ref_vids[: max(1, max_vids)]:
                if not isinstance(entry, dict):
                    continue
                kind_tag = clean(entry.get("kind")).lower()
                raw_val = str(entry.get("value") or "").strip()
                if not raw_val:
                    continue
                if kind_tag == "asset":
                    asset = self.gallery.get_asset(clean(raw_val))
                    if not asset or asset["media_type"] != "video":
                        continue
                    if asset["path"].is_file():
                        reference_videos.append(str(asset["path"]))
                    elif asset.get("remote_url"):
                        reference_videos.append(asset["remote_url"])
                elif raw_val.lower().startswith(("https://", "http://", "data:video/")):
                    reference_videos.append(raw_val)
        else:
            raw_ref_videos = payload.get("reference_videos") or []
            if isinstance(raw_ref_videos, list) and raw_ref_videos:
                if not spec.get("supports_reference_videos"):
                    raise ValueError(f"模型 {model} 不支持参考视频（请改用 Seedance 系列、wan-3.0 或 magi2）")
                for item in raw_ref_videos[: max(1, max_vids)]:
                    val = str(item or "").strip()
                    if val.lower().startswith(("https://", "http://", "data:video/")):
                        reference_videos.append(val)

            ref_vid_asset_ids = payload.get("reference_video_asset_ids") or []
            if isinstance(ref_vid_asset_ids, list) and ref_vid_asset_ids:
                if not spec.get("supports_reference_videos"):
                    raise ValueError(f"模型 {model} 不支持参考视频（请改用 Seedance 系列、wan-3.0 或 magi2）")
                for asset_id in ref_vid_asset_ids[: max(1, max_vids)]:
                    if max_vids and len(reference_videos) >= max_vids:
                        break
                    asset = self.gallery.get_asset(clean(asset_id))
                    if not asset or asset["media_type"] != "video":
                        continue
                    if asset["path"].is_file():
                        reference_videos.append(str(asset["path"]))
                    elif asset.get("remote_url"):
                        reference_videos.append(asset["remote_url"])

        max_auds = int(spec.get("max_reference_audios", 0) or 0)
        reference_audios: list[str] = []
        raw_ref_audios = payload.get("reference_audios") or []
        if isinstance(raw_ref_audios, list) and raw_ref_audios:
            if not spec.get("supports_reference_audios"):
                raise ValueError(f"模型 {model} 不支持参考音频（请改用 Seedance 系列、wan-3.0、magi2 或 minimax-h3）")
            for item in raw_ref_audios[: max(1, max_auds)]:
                val = str(item or "").strip()
                if val.lower().startswith(("https://", "http://", "data:audio/", "data:video/mp4;base64,")):
                    reference_audios.append(val)

        lower_model = model.lower()
        if lower_model.startswith("seedance") and task_mode in {"edit", "extend"}:
            if len(reference_videos) != 1 or reference_urls or reference_audios or last_frame_url:
                raise ValueError("Seedance 视频编辑与续拍延长模式必须且只能传入 1 段参考视频，不能同时混传图片或音频")
            if resolution in {"1080p", "4k"}:
                resolution = "720p"
        elif lower_model.startswith("seedance") and reference_videos and resolution in {"1080p", "4k"}:
            resolution = "720p"
        elif lower_model == "grok-imagine-video-1.5" and resolution == "1080p" and (
            last_frame_url or len(reference_urls) > 1 or (len(reference_urls) == 1 and grok_ref_mode == "reference")
        ):
            resolution = "720p"

        max_total = int(spec.get("max_total_references", 20) or 20)
        if (len(reference_urls) + len(reference_videos) + len(reference_audios)) > max_total:
            raise ValueError(f"模型 {model} 单次最多支持 {max_total} 个参考素材")

        resume_task_id = clean(payload.get("resume_task_id"))
        if resume_task_id and not re.fullmatch(r"[A-Za-z0-9_.:-]{4,120}", resume_task_id):
            raise ValueError("invalid resume_task_id")

        job_id = secrets.token_hex(8)
        created_at = now_iso()
        mode = (
            task_mode
            if task_mode != "generate"
            else ("reference-to-video" if (reference_videos or (reference_urls and reference_audios)) else ("audio-to-video" if reference_audios else ("image-to-video" if (reference_urls or last_frame_url) else "text-to-video")))
        )
        project_id = clean(payload.get("project_id")) or self.gallery.active_project_id() or "default"
        job = {
            "id": job_id,
            "media_type": "video",
            "project_id": project_id,
            "name": derive_smart_job_title(prompt, payload.get("filename"), "video"),
            "status": "queued",
            "created_at": created_at,
            "updated_at": created_at,
            "completed_at": "",
            "prompt": prompt,
            "model": model,
            "connection_id": connection["id"],
            "connection_name": connection["name"],
            "protocol": "openai-video",
            "mode": mode,
            "aspect_ratio": aspect_ratio,
            "resolution": resolution,
            "seconds": seconds,
            "task_mode": task_mode,
            **({"seed": seed_val} if seed_val is not None else {}),
            "remote_task_id": resume_task_id,
            "count": 1,
            "concurrency": 1,
            "progress": [],
            "result": {
                "media_type": "video",
                "model": model,
                "protocol": "openai-video",
                "mode": mode,
                "requested": 1,
                "succeeded": 0,
                "failed": 0,
                "duration_seconds": 0,
                "videos": [],
                "images": [],
                "failures": [],
            },
            "error": "",
        }
        with self.lock:
            self.jobs[job_id] = job
        media_bundle = {
            "reference_images": reference_urls,
            "reference_videos": reference_videos,
            "reference_audios": reference_audios,
            "last_frame": last_frame_url,
            "grok_ref_mode": grok_ref_mode,
            "seed": seed_val,
        }
        threading.Thread(
            target=self.run_video,
            args=(job_id, payload, connection, media_bundle),
            daemon=True,
        ).start()
        return copy.deepcopy(job)

    def run_video(
        self,
        job_id: str,
        payload: dict[str, Any],
        connection: dict[str, Any],
        media_bundle: dict[str, Any],
    ) -> None:
        job = self.jobs[job_id]
        target_dir = self.gallery.project_output_dir(job.get("project_id"))
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        stem = job_output_stem(payload.get("filename") or "video", job_id)
        output = target_dir / f"{stem}.mp4"
        payload_temp = CACHE_DIR / f".video-payload-{job_id}-{secrets.token_hex(3)}.json"
        command = [
            sys.executable,
            str(GENERATE_VIDEO_SCRIPT),
            "--model", job["model"],
            "--prompt", job["prompt"],
            "--seconds", str(job["seconds"]),
            "--resolution", job["resolution"],
            "--aspect-ratio", job["aspect_ratio"],
            "--task-mode", job.get("task_mode", "generate"),
            "--output", str(output),
            "--job-id", job_id,
            "--name", job["name"],
            "--gallery-dir", str(self.output_dir),
            "--connection-id", job["connection_id"],
            "--connection-name", job["connection_name"],
            "--payload-json", str(payload_temp),
            "--no-history",
        ]
        if clean(job.get("remote_task_id")):
            command += ["--resume-task-id", clean(job.get("remote_task_id"))]
        vid_timeout = _nonnegative_int(payload.get("timeout"), 0)
        if vid_timeout >= 120:
            command += ["--timeout", str(min(1800, vid_timeout))]
        vid_style = _nonnegative_int(payload.get("style"), 0)
        if job["model"].lower() == "minimax-h3" and 1 <= vid_style <= 4:
            command += ["--style", str(vid_style)]

        started_at = now_iso()
        job.update(status="running", started_at=started_at, updated_at=started_at)
        try:
            payload_temp.write_text(json.dumps(media_bundle, ensure_ascii=False), encoding="utf-8")
            try:
                os.chmod(payload_temp, 0o600)
            except OSError:
                pass
            environment = os.environ.copy()
            environment["KLONG_API_KEY"] = connection["api_key"]
            environment["KLONG_BASE_URL"] = connection["base_url"]
            environment["KLONG_DEFAULT_MODEL"] = connection["default_model"]
            environment["PYTHONIOENCODING"] = "utf-8"
            environment["PYTHONUTF8"] = "1"
            process = subprocess.Popen(
                command,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=environment,
            )
            assert process.stderr is not None
            for line in process.stderr:
                stripped = line.strip()
                with self.lock:
                    job["progress"] = (job["progress"] + [stripped])[-80:]
                    task_match = re.search(r"task_id=([A-Za-z0-9_.:-]+)", stripped)
                    if task_match:
                        job["remote_task_id"] = task_match.group(1)
                    job["updated_at"] = now_iso()
            stdout = process.stdout.read() if process.stdout else ""
            return_code = process.wait()
            result = None
            try:
                output_payload = json.loads(stdout.strip().splitlines()[-1])
                result = output_payload.get("result", output_payload)
                if not isinstance(result, dict):
                    result = None
            except (ValueError, IndexError):
                result = None

            completed_at = now_iso()
            if result is None:
                err_msg = stdout.strip() or "Video generation failed"
                result = {
                    "media_type": "video",
                    "model": job["model"],
                    "protocol": "openai-video",
                    "mode": job["mode"],
                    "requested": 1,
                    "succeeded": 0,
                    "failed": 1,
                    "videos": [],
                    "images": [],
                    "failures": [{"error": err_msg}],
                }
            result_error = ""
            if result.get("failures"):
                result_error = "; ".join(clean(item.get("error")) for item in result["failures"] if clean(item.get("error")))
            status = "completed" if return_code == 0 else "failed"
            if return_code != 0 and isinstance(result, dict) and "remote_task_id" in result:
                job["remote_task_id"] = clean(result.get("remote_task_id"))
            job.update(
                status=status,
                updated_at=completed_at,
                completed_at=completed_at,
                error="" if return_code == 0 else (result_error or "Video generation failed")[:1000],
            )
            job["result"] = self.gallery.record_job(job, payload, result)
        except OSError as exc:
            completed_at = now_iso()
            job.update(status="failed", updated_at=completed_at, completed_at=completed_at, error=str(exc)[:1000])
        finally:
            payload_temp.unlink(missing_ok=True)

    def _create_image_job(
        self,
        payload: dict[str, Any],
        prompt: str,
        model: str,
        connection: dict[str, Any],
        model_info: dict[str, Any],
    ) -> dict[str, Any]:
        count = int(payload.get("count", 1))
        concurrency = int(payload.get("concurrency") or min(count, 8))
        if not 1 <= count <= 100 or not 1 <= concurrency <= count:
            raise ValueError("count must be 1-100 and concurrency must be between 1 and count")

        continue_job_id = clean(payload.get("continue_job_id"))
        if continue_job_id and not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", continue_job_id):
            raise ValueError("invalid task id")
        with self.lock:
            active = self.jobs.get(continue_job_id) if continue_job_id else None
            if active and active.get("status") in {"queued", "running"}:
                raise ValueError("当前任务仍在生成，请完成后再追加")
        previous_job = self.get(continue_job_id) if continue_job_id else None
        if continue_job_id and not previous_job:
            raise ValueError("要继续的任务不存在")

        input_images = normalize_input_images(payload)
        asset_paths: list[str] = []
        raw_asset_ids = payload.get("reference_asset_ids") or []
        if isinstance(raw_asset_ids, list):
            for aid in raw_asset_ids[:MAX_INPUT_IMAGES]:
                asset = self.gallery.get_asset(clean(aid))
                if asset and asset["media_type"] == "image":
                    asset_paths.append(str(asset["path"]))
        if not input_images and not asset_paths and previous_job and isinstance(previous_job.get("reference_files"), list):
            for fname in previous_job["reference_files"][:MAX_INPUT_IMAGES]:
                ref_p = (self.gallery.refs_dir / clean(fname)).resolve()
                if ref_p.parent == self.gallery.refs_dir.resolve() and ref_p.is_file():
                    asset_paths.append(str(ref_p))

        reference_files = self.gallery.persist_reference_inputs(input_images, asset_paths)
        hydrated_refs = self.gallery.hydrate_references(reference_files)
        raw_submitted_ratio = clean(payload.get("submitted_aspect_ratio") or payload.get("aspect_ratio") or (previous_job.get("submitted_aspect_ratio") if previous_job else ""))
        raw_submitted_tier = clean(payload.get("submitted_image_size") or payload.get("image_size") or (previous_job.get("submitted_image_size") if previous_job else "")).upper()
        if raw_submitted_ratio.lower() == "auto":
            raw_submitted_ratio = ""
        if raw_submitted_tier.lower() == "auto":
            raw_submitted_tier = ""

        payload = {
            **payload,
            "input_images": input_images,
            "_asset_paths": asset_paths,
            "reference_files": reference_files,
            "submitted_aspect_ratio": raw_submitted_ratio,
            "submitted_image_size": raw_submitted_tier,
        }
        payload.pop("input_image", None)
        previous_result, previous_batches = continuation_result(previous_job)
        job_id = continue_job_id or secrets.token_hex(8)
        batch_id = secrets.token_hex(8)
        created_at = now_iso()
        mode = "image-to-image" if (input_images or asset_paths) else "text-to-image"
        size = clean(payload.get("size"))
        requested_protocol = clean(payload.get("protocol"))
        if not requested_protocol and connection.get("m2a_protocol"):
            requested_protocol = "m2a"
        model_family = model.lower()
        is_gemini = requested_protocol == "gemini" or (
            requested_protocol != "m2a" and (model_info.get("protocol") == "gemini" or model_family.startswith("gemini-"))
        )
        exact_model = model_family.startswith("gpt-image-") and model_family.endswith("-exact")
        if size and not exact_model and not model_family.startswith(("nano-banana", "nana-banana")) and not is_gemini:
            size, _ = constrain_image_size(size)
        aspect_ratio = clean(payload.get("aspect_ratio"))
        image_size = clean(payload.get("image_size")).upper()
        if aspect_ratio.lower() == "auto":
            aspect_ratio = ""
        if image_size.lower() == "auto":
            image_size = ""
        if is_gemini or requested_protocol == "m2a":
            if aspect_ratio and aspect_ratio not in GEMINI_RATIOS:
                raise ValueError(f"Unsupported aspect_ratio={aspect_ratio}")
            if image_size and image_size not in GEMINI_IMAGE_SIZES:
                raise ValueError(f"Unsupported image_size={image_size}")
            preset = GEMINI_SIZE_PRESETS.get(size)
            if preset:
                aspect_ratio = aspect_ratio or preset[0]
                image_size = image_size or preset[1]
            if is_gemini:
                size = ""
        else:
            aspect_ratio = ""
            image_size = ""
        payload = {
            **payload,
            "protocol": requested_protocol,
            "size": size,
            "aspect_ratio": aspect_ratio,
            "image_size": image_size,
        }
        batch = {
            "id": batch_id,
            "status": "queued",
            "created_at": created_at,
            "completed_at": "",
            "prompt": prompt,
            "model": model,
            "size": size,
            "aspect_ratio": aspect_ratio,
            "image_size": image_size,
            "submitted_aspect_ratio": raw_submitted_ratio or aspect_ratio,
            "submitted_image_size": raw_submitted_tier or image_size,
            "reference_files": reference_files,
            "mode": mode,
            "protocol": requested_protocol,
            "connection_id": connection["id"],
            "connection_name": connection["name"],
            "count": count,
            "concurrency": concurrency,
        }
        queued_result = merge_generation_batch(previous_result, previous_batches, batch, {}, "queued")
        queued_result["media_type"] = "image"
        project_id = clean(payload.get("project_id")) or (clean(previous_job.get("project_id")) if previous_job else "") or self.gallery.active_project_id() or "default"
        job = {
            "id": job_id,
            "media_type": "image",
            "project_id": project_id,
            "batch_id": batch_id,
            "name": (
                derive_smart_job_title(prompt, previous_job.get("name"), "image")
                if previous_job
                else derive_smart_job_title(prompt, payload.get("filename"), "image")
            ),
            "status": "queued",
            "created_at": previous_job.get("created_at") if previous_job else created_at,
            "updated_at": created_at,
            "completed_at": "",
            "prompt": prompt,
            "model": model,
            "connection_id": connection["id"],
            "connection_name": connection["name"],
            "protocol": requested_protocol,
            "mode": mode,
            "size": size,
            "aspect_ratio": aspect_ratio,
            "image_size": image_size,
            "submitted_aspect_ratio": raw_submitted_ratio or aspect_ratio,
            "submitted_image_size": raw_submitted_tier or image_size,
            "reference_files": reference_files,
            "references": hydrated_refs,
            "reference_count": len(hydrated_refs),
            "count": count,
            "concurrency": concurrency,
            "progress": [],
            "result": queued_result,
            "error": "",
        }
        with self.lock:
            self.jobs[job_id] = job
        threading.Thread(
            target=self.run,
            args=(job_id, payload, connection, previous_result, previous_batches, batch),
            daemon=True,
        ).start()
        return copy.deepcopy(job)

    def run(
        self,
        job_id: str,
        payload: dict[str, Any],
        connection: dict[str, Any],
        previous_result: dict[str, Any],
        previous_batches: list[dict[str, Any]],
        batch: dict[str, Any],
    ) -> None:
        job = self.jobs[job_id]
        target_dir = self.gallery.project_output_dir(job.get("project_id"))
        stem = job_output_stem(payload.get("filename"), batch["id"])
        output = target_dir / f"{stem}.png"
        command = [
            sys.executable,
            str(GENERATE_SCRIPT),
            "--model", job["model"],
            "--prompt", str(payload["prompt"]),
            "--output", str(output),
            "--count", str(batch["count"]),
            "--concurrency", str(batch["concurrency"]),
            "--job-id", batch["id"],
            "--name", job["name"],
            "--gallery-dir", str(self.output_dir),
            "--connection-id", job["connection_id"],
            "--connection-name", job["connection_name"],
            "--no-history",
        ]
        protocol, size = clean(payload.get("protocol")), clean(payload.get("size"))
        quality = clean(payload.get("quality"))
        delivery = clean(payload.get("delivery")).lower()
        output_format = clean(payload.get("output_format")).lower()
        if protocol in {"openai", "gemini", "m2a"}:
            command += ["--protocol", protocol]
        if delivery in {"auto", "url", "b64"}:
            command += ["--delivery", delivery]
        if output_format in {"auto", "png", "jpeg", "webp", "gif", "svg"}:
            command += ["--output-format", output_format]
        if output_format == "gif":
            fc = _nonnegative_int(payload.get("frame_count"), 0)
            fd = _nonnegative_int(payload.get("frame_duration_ms"), 0)
            if fc > 0:
                command += ["--frame-count", str(min(120, fc))]
            if fd > 0:
                command += ["--frame-duration-ms", str(min(10000, fd))]
            if payload.get("gif_only", True):
                command += ["--gif-only"]
        if protocol in {"gemini", "m2a"} or job["model"].lower().startswith("gemini-"):
            aspect_ratio = clean(payload.get("aspect_ratio"))
            image_size = clean(payload.get("image_size")).upper()
            if aspect_ratio:
                command += ["--aspect-ratio", aspect_ratio]
            if image_size:
                command += ["--image-size", image_size]
            if protocol == "m2a" and size:
                command += ["--size", size]
        elif size:
            command += ["--size", size]
        else:
            aspect_ratio = clean(payload.get("aspect_ratio"))
            image_size = clean(payload.get("image_size")).upper()
            if aspect_ratio and aspect_ratio in GEMINI_RATIOS:
                command += ["--aspect-ratio", aspect_ratio]
            if image_size and image_size in GEMINI_IMAGE_SIZES:
                command += ["--image-size", image_size]
        if quality and quality != "auto":
            command += ["--quality", quality]
        img_timeout = _nonnegative_int(payload.get("timeout"), 0)
        if img_timeout >= 120:
            command += ["--timeout", str(min(1800, img_timeout))]
        img_retries = _nonnegative_int(payload.get("retries"), -1)
        if 0 <= img_retries <= 3:
            command += ["--retries", str(img_retries)]
        for existing_path in payload.get("_asset_paths") or []:
            command += ["--input-image", str(existing_path)]

        def finish(batch_result: dict[str, Any], status: str, error: str = "") -> None:
            completed_at = now_iso()
            completed_batch = {**batch, "status": status, "completed_at": completed_at}
            merged = merge_generation_batch(previous_result, previous_batches, completed_batch, batch_result, status)
            merged["media_type"] = "image"
            job.update(
                status=status,
                updated_at=completed_at,
                completed_at=completed_at,
                result=merged,
                error=error[:1000],
            )
            job["result"] = self.gallery.record_job(job, payload, merged)

        temp_paths: list[str] = []
        try:
            for index, image_data in enumerate(payload.get("input_images") or [], start=1):
                header, encoded = image_data.split(",", 1)
                matched = re.fullmatch(r"data:(image/(?:png|jpeg|webp));base64", header, re.IGNORECASE)
                if not matched:
                    raise ValueError(f"reference image {index} must be a PNG, JPEG, or WebP data URL")
                mime_type = matched.group(1).lower()
                content = base64.b64decode(encoded, validate=True)
                if not content or len(content) > MAX_INPUT_BYTES:
                    raise ValueError(f"reference image {index} must be non-empty and not exceed 20 MiB")
                if image_mime(content) != mime_type:
                    raise ValueError(f"reference image {index} content does not match its MIME type")
                suffix = ".png" if mime_type == "image/png" else ".webp" if mime_type == "image/webp" else ".jpg"
                handle = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
                temp_paths.append(handle.name)
                try:
                    handle.write(content)
                finally:
                    handle.close()
                command += ["--input-image", handle.name]
            mask_data = str(payload.get("mask_image") or "").strip()
            if mask_data and output_format not in {"gif", "svg"}:
                m_header, m_encoded = mask_data.split(",", 1)
                m_matched = re.fullmatch(r"data:(image/(?:png|jpeg|webp));base64", m_header, re.IGNORECASE)
                if not m_matched:
                    raise ValueError("mask image must be a PNG, JPEG, or WebP data URL")
                m_mime = m_matched.group(1).lower()
                m_bytes = base64.b64decode(m_encoded, validate=True)
                if not m_bytes or len(m_bytes) > MAX_INPUT_BYTES:
                    raise ValueError("mask image must be non-empty and not exceed 20 MiB")
                if image_mime(m_bytes) != m_mime:
                    raise ValueError("mask image content does not match its MIME type")
                m_sfx = ".png" if m_mime == "image/png" else ".webp" if m_mime == "image/webp" else ".jpg"
                m_handle = tempfile.NamedTemporaryFile(delete=False, suffix=m_sfx)
                temp_paths.append(m_handle.name)
                try:
                    m_handle.write(m_bytes)
                finally:
                    m_handle.close()
                command += ["--mask", m_handle.name]
        except (binascii.Error, OSError, TypeError, ValueError) as exc:
            for temp_path in temp_paths:
                Path(temp_path).unlink(missing_ok=True)
            message = f"Invalid input image: {exc}"
            finish({"failed": batch["count"], "failures": [{"error": message}]}, "failed", message)
            return

        started_at = now_iso()
        job.update(status="running", started_at=started_at, updated_at=started_at)
        running_result = copy.deepcopy(job["result"])
        if running_result.get("batches"):
            running_result["batches"][-1]["status"] = "running"
        if running_result.get("current_batch"):
            running_result["current_batch"]["status"] = "running"
        job["result"] = running_result
        try:
            environment = os.environ.copy()
            environment["KLONG_API_KEY"] = connection["api_key"]
            environment["KLONG_BASE_URL"] = connection["base_url"]
            environment["KLONG_DEFAULT_MODEL"] = connection["default_model"]
            environment["KLONG_M2A_PROTOCOL"] = "1" if connection.get("m2a_protocol") else "0"
            environment["PYTHONIOENCODING"] = "utf-8"
            environment["PYTHONUTF8"] = "1"
            process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace", env=environment)
            assert process.stderr is not None
            partial_images: list[dict[str, Any]] = []
            for line in process.stderr:
                stripped = line.strip()
                if stripped.startswith("[partial_json] "):
                    try:
                        p_item = json.loads(stripped[len("[partial_json] "):])
                        if isinstance(p_item, dict):
                            partial_images.append(p_item)
                            partial_images.sort(key=lambda x: int(x.get("index") or 0))
                            decorated_partial = self.gallery._decorate_media_list(partial_images)
                            with self.lock:
                                running_batch = {**batch, "status": "running"}
                                live_merged = merge_generation_batch(
                                    previous_result,
                                    previous_batches,
                                    running_batch,
                                    {
                                        "media_type": "image",
                                        "model": job["model"],
                                        "requested": batch["count"],
                                        "concurrency": batch["concurrency"],
                                        "succeeded": len(decorated_partial),
                                        "failed": 0,
                                        "images": decorated_partial,
                                        "failures": [],
                                    },
                                    "running",
                                )
                                live_merged["media_type"] = "image"
                                job["result"] = live_merged
                                job["updated_at"] = now_iso()
                    except ValueError:
                        pass
                    continue
                with self.lock:
                    job["progress"] = (job["progress"] + [stripped])[-80:]
            stdout = process.stdout.read() if process.stdout else ""
            return_code = process.wait()
            try:
                output_payload = json.loads(stdout.strip().splitlines()[-1])
                result = output_payload.get("result", output_payload)
                if not isinstance(result, dict):
                    result = None
            except (ValueError, IndexError):
                result = None
            result_error = ""
            if result and result.get("failures"):
                result_error = "; ".join(clean(item.get("error")) for item in result["failures"] if clean(item.get("error")))
            if result is None:
                result = {"failed": batch["count"], "failures": [{"error": stdout.strip() or "Generation failed"}]}
            finish(
                result,
                "completed" if return_code == 0 else "failed",
                "" if return_code == 0 else (result_error or stdout.strip() or "Generation failed"),
            )
        except OSError as exc:
            try:
                finish({"failed": batch["count"], "failures": [{"error": str(exc)}]}, "failed", str(exc))
            except OSError:
                job.update(status="failed", updated_at=now_iso(), completed_at=now_iso(), error=str(exc))
        finally:
            for temp_path in temp_paths:
                Path(temp_path).unlink(missing_ok=True)

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self.lock:
            current = copy.deepcopy(self.jobs[job_id]) if job_id in self.jobs else None
        return current or self.gallery.historical_job(job_id)

    @staticmethod
    def _summary(job: dict[str, Any]) -> dict[str, Any]:
        result = job.get("result") or {}
        media_type = clean(job.get("media_type") or result.get("media_type")) or ("video" if result.get("videos") else "image")
        images = result.get("images") or []
        videos = result.get("videos") or []
        thumbnail_url = next((clean(image.get("url")) for image in images if clean(image.get("url"))), "")
        video_url = next((clean(video.get("url")) for video in videos if clean(video.get("url"))), "")
        return {
            "id": job.get("id", ""),
            "media_type": media_type,
            "project_id": clean(job.get("project_id")) or "default",
            "name": job.get("name", ""),
            "status": job.get("status", ""),
            "created_at": job.get("created_at", ""),
            "updated_at": job.get("updated_at") or job.get("completed_at") or job.get("created_at", ""),
            "completed_at": job.get("completed_at", ""),
            "model": job.get("model", ""),
            "prompt": clean(job.get("prompt"))[:140],
            "full_prompt": str(job.get("prompt") or ""),
            "connection_id": job.get("connection_id", ""),
            "connection_name": job.get("connection_name", ""),
            "submitted_aspect_ratio": clean(job.get("submitted_aspect_ratio") or job.get("aspect_ratio")),
            "submitted_image_size": clean(job.get("submitted_image_size") or job.get("image_size")),
            "reference_count": int(job.get("reference_count") or len(job.get("references") or job.get("reference_files") or [])),
            "count": result.get("requested", job.get("count", 1)),
            "concurrency": job.get("concurrency", 1),
            "succeeded": result.get("succeeded", 0),
            "failed": result.get("failed", 0),
            "duration_seconds": result.get("duration_seconds", 0),
            "thumbnail_url": thumbnail_url,
            "video_url": video_url,
            "error": clean(job.get("error"))[:240],
        }

    def history(self, limit: int = 50, media_type: str = "all", project_id: str = "all") -> dict[str, Any]:
        if not 1 <= limit <= 100:
            raise ValueError("history limit must be 1-100")
        merged = {job["id"]: job for job in self.gallery.historical_jobs()}
        with self.lock:
            merged.update({job_id: copy.deepcopy(job) for job_id, job in self.jobs.items()})
        jobs = sorted(merged.values(), key=lambda job: str(job.get("updated_at") or job.get("created_at", "")), reverse=True)
        summaries = [self._summary(job) for job in jobs]
        if media_type in {"image", "video"}:
            summaries = [item for item in summaries if item.get("media_type") == media_type]
        if project_id and project_id != "all":
            summaries = [item for item in summaries if (item.get("project_id") or "default") == project_id]
        return {"items": summaries[:limit], "total": len(summaries)}

    def delete_history(self, job_id: str) -> dict[str, Any]:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", job_id):
            raise ValueError("invalid job id")
        with self.lock:
            current = self.jobs.get(job_id)
            if current and current.get("status") in {"queued", "running"}:
                raise ValueError("生成中的任务不能删除")
            removed = self.jobs.pop(job_id, None) is not None
        hidden = self.gallery.hide_job_history(job_id)
        if not removed and not hidden:
            raise ValueError("任务不存在")
        return {"id": job_id, "deleted": True, "images_preserved": True}


class AppServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        address: tuple[str, int],
        library: Library,
        settings: Settings,
        gallery: Gallery,
        jobs: Jobs,
        token: str,
        storage_state: dict[str, object],
    ):
        super().__init__(address, Handler)
        self.library, self.settings, self.gallery, self.jobs, self.token = library, settings, gallery, jobs, token
        self.storage_lock = threading.RLock()
        self.storage_source = str(storage_state["source"])
        self.storage_locked = bool(storage_state["locked"])
        self.default_output_dir = Path(storage_state["default_path"]).resolve()
        self.agent = AgentManager(
            self.gallery.output_dir,
            dispatch_job=self.create_job,
            list_assets=lambda mtype, limit: self.gallery.recent_assets(mtype, limit),
            resolve_chat_connection=lambda cid, model: self.settings.resolve(cid, target_model=model),
            default_image_model=self._preferred_image_model,
            default_video_model=self._preferred_video_model,
            available_image_models=lambda: self.settings.snapshot().get("keyring", {}).get("image_models") or [],
            available_video_models=lambda: self.settings.snapshot().get("keyring", {}).get("video_models") or [],
            resolve_asset_vision=self._resolve_asset_vision,
            resolve_asset_path=self._resolve_asset_path,
            search_prompts=self._search_prompts_for_agent,
            cli_agent_paths=self.settings.cli_agent_paths,
        )

    def _resolve_asset_path(self, asset_id: str) -> Path | None:
        asset = self.gallery.get_asset(clean(asset_id))
        if not asset:
            return None
        p = asset.get("path")
        return p if isinstance(p, Path) and p.is_file() else None

    def _search_prompts_for_agent(self, keyword: str, category: str, limit: int) -> list[dict[str, Any]]:
        lim = max(1, min(8, int(limit or 5)))
        kw = clean(keyword)
        cat = clean(category)
        if cat.lower() == "all":
            cat = ""
        page = self.library.page(0, lim, kw, "", cat)
        items = page.get("items") or []
        if not items and cat:
            page = self.library.page(0, lim, f"{kw} {cat}".strip(), "", "")
            items = page.get("items") or []
        return [
            {
                "id": str(it.get("id") or ""),
                "title": str(it.get("title") or ""),
                "category": str(it.get("category") or ""),
                "source_name": str(it.get("source_name") or ""),
                "image_model": str(it.get("image_model") or ""),
                "prompt": str(it.get("prompt") or "")[:1800],
            }
            for it in items
        ]

    def _resolve_asset_vision(self, asset_id: str) -> tuple[str, str] | None:
        asset = self.gallery.get_asset(clean(asset_id))
        if not asset or asset.get("media_type") != "image":
            return None
        try:
            raw = asset["path"].read_bytes()
            if not raw or len(raw) > 8 * 1024 * 1024:
                return None
            mime = image_mime(raw, "image/png")
            if mime == "application/octet-stream":
                return None
            return mime, base64.b64encode(raw).decode("ascii")
        except OSError:
            return None

    def _preferred_image_model(self) -> str:
        snap = self.settings.snapshot()
        imgs = snap.get("keyring", {}).get("image_models") or []
        for candidate in ("gpt-image-2.5", "gpt-image-2", "seedream-5.5", "nano-banana-pro", "gemini-3.1-flash-image-preview"):
            if candidate in imgs:
                return candidate
        return imgs[0] if imgs else "gpt-image-2"

    def _preferred_video_model(self) -> str:
        snap = self.settings.snapshot()
        vids = snap.get("keyring", {}).get("video_models") or []
        for candidate in ("seedance2.5", "seedance2.5-flash", "seedance2.0", "wan-3.0"):
            if candidate in vids:
                return candidate
        return vids[0] if vids else "seedance2.5"

    def catalog_snapshot(self, *, base_url: str | None = None, force: bool = False) -> dict[str, Any]:
        target_base = clean(base_url) or self.settings.snapshot().get("base_url") or DEFAULT_BASE_URL
        catalog = sync_pricing_catalog(target_base, force=force)
        return {
            "base_url": catalog.get("base_url", target_base),
            "fetched_at": catalog.get("fetched_at", 0),
            "groups": catalog.get("groups", {}),
            "group_ratios": catalog.get("group_ratios", {}),
            "models": list((catalog.get("models") or {}).values()),
            "video_specs": BUILTIN_VIDEO_SPECS,
        }

    def storage_snapshot(self) -> dict[str, Any]:
        stats = self.gallery.storage_stats()
        return {
            "output_dir": str(self.gallery.output_dir),
            "default_output_dir": str(self.default_output_dir),
            "source": self.storage_source,
            "locked": self.storage_locked,
            **stats,
        }

    def create_job(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self.storage_lock:
            return self.jobs.create(payload)

    def change_output_dir(self, value: object = None, reset: bool = False) -> dict[str, Any]:
        with self.storage_lock:
            if self.storage_locked:
                label = "KLONG_OUTPUT_DIR" if self.storage_source == "environment" else "--output-dir"
                raise ValueError(f"作品库位置由 {label} 控制，请修改启动配置后重启")
            if self.jobs.has_active_jobs():
                raise ValueError("有任务正在生成，完成后才能切换作品库位置")
            target = validate_output_directory(self.default_output_dir if reset else value)
            self.settings.set_output_dir(None if reset else target)
            self.gallery = Gallery(target)
            self.jobs = Jobs(self.gallery, self.settings)
            self.agent.set_output_dir(target)
            self.storage_source = "default" if reset else "saved"
            return self.storage_snapshot()


class Handler(BaseHTTPRequestHandler):
    server: AppServer

    def log_message(self, fmt: str, *args: object) -> None:
        print(f"[studio] {self.address_string()} {fmt % args}", file=sys.stderr)

    def allowed_host(self) -> bool:
        host = self.headers.get("Host", "").split(":", 1)[0].strip("[]").lower()
        return host in {"127.0.0.1", "localhost", "::1"}

    def json_response(self, payload: object, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def preview_response(self, item_id: str) -> None:
        item = self.server.library.get(item_id)
        if not item:
            self.send_error(HTTPStatus.NOT_FOUND, "prompt not found")
            return
        preview_url = clean(item.get("preview"))
        if not preview_url:
            self.send_error(HTTPStatus.NOT_FOUND, "prompt has no preview")
            return

        cache_key = hashlib.sha256(f"{item_id}\n{preview_url}".encode()).hexdigest()
        cache_path = PREVIEW_CACHE_DIR / f"{cache_key}.img"
        try:
            if cache_path.is_file():
                payload = cache_path.read_bytes()
            else:
                validate_public_https_url(preview_url)
                request = Request(
                    preview_url,
                    headers={
                        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36",
                        "Accept": "image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.1",
                    },
                )
                opener = build_opener(PublicHttpsRedirectHandler())
                with opener.open(request, timeout=SOURCE_TIMEOUT) as response:
                    validate_public_https_url(response.geturl())
                    fallback_mime = response.headers.get_content_type()
                    payload = response.read(MAX_PREVIEW_BYTES + 1)
                if len(payload) > MAX_PREVIEW_BYTES:
                    raise ValueError("preview image exceeds 12 MiB")
                if image_mime(payload, fallback_mime) == "application/octet-stream":
                    raise ValueError("preview response is not a supported image")
                PREVIEW_CACHE_DIR.mkdir(parents=True, exist_ok=True)
                temporary_path = PREVIEW_CACHE_DIR / f".{cache_key}.{secrets.token_hex(4)}.tmp"
                temporary_path.write_bytes(payload)
                try:
                    temporary_path.replace(cache_path)
                finally:
                    temporary_path.unlink(missing_ok=True)

            mime = image_mime(payload)
            if mime == "application/octet-stream":
                raise ValueError("cached preview is not a supported image")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "public, max-age=86400, immutable")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(payload)
        except (OSError, ValueError, HTTPError, URLError, socket.gaierror) as exc:
            self.send_error(HTTPStatus.BAD_GATEWAY, str(exc)[:200])

    def gallery_image_response(self, image_id: str, download: bool = False) -> None:
        try:
            target = self.server.gallery.resolve_image(image_id)
            size = target.stat().st_size
            with target.open("rb") as handle:
                guessed = mimetypes.guess_type(target.name)[0] or ("video/mp4" if target.suffix.lower() == ".mp4" else "")
                mime = media_mime(handle.read(64), guessed)
                if mime == "application/octet-stream":
                    raise ValueError("unsupported media format")

                range_header = self.headers.get("Range", "")
                start, end = 0, size - 1
                is_partial = False
                if range_header.startswith("bytes=") and not download and size > 0:
                    match = re.match(r"bytes=(\d*)-(\d*)", range_header)
                    if match:
                        s_raw, e_raw = match.groups()
                        if not s_raw and e_raw:
                            suffix_len = int(e_raw)
                            if suffix_len > 0:
                                start = max(0, size - suffix_len)
                                end = size - 1
                                is_partial = True
                        elif s_raw:
                            start = min(size - 1, int(s_raw))
                            if e_raw:
                                end = min(size - 1, int(e_raw))
                            if start <= end:
                                is_partial = True

                length = max(0, end - start + 1) if size > 0 else 0
                handle.seek(start)
                self.send_response(HTTPStatus.PARTIAL_CONTENT if is_partial else HTTPStatus.OK)
                self.send_header("Content-Type", mime)
                self.send_header("Accept-Ranges", "bytes")
                if is_partial:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                self.send_header("Content-Length", str(length))
                self.send_header("Cache-Control", "private, max-age=3600")
                self.send_header("X-Content-Type-Options", "nosniff")
                if mime == "image/svg+xml":
                    self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
                if download:
                    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "-", target.name) or "media"
                    self.send_header("Content-Disposition", f'attachment; filename="{safe_name}"')
                self.end_headers()

                remaining = length
                while remaining > 0:
                    chunk = handle.read(min(1024 * 1024, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            return
        except (OSError, ValueError) as exc:
            self.send_error(HTTPStatus.NOT_FOUND, str(exc)[:200])

    def remote_download_response(self, remote_url: str, suggested_name: str) -> None:
        try:
            validate_public_https_url(remote_url)
            req = Request(
                remote_url,
                headers={
                    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126 Safari/537.36",
                    "Accept": "*/*",
                },
            )
            opener = build_opener(PublicHttpsRedirectHandler())
            with opener.open(req, timeout=120) as upstream:
                validate_public_https_url(upstream.geturl())
                content_type = upstream.headers.get_content_type() or "application/octet-stream"
                raw_len = upstream.headers.get("Content-Length", "")
                safe_name = re.sub(r"[^A-Za-z0-9._-]+", "-", suggested_name).strip("-") or "klong-media"
                if "." not in safe_name:
                    ext = ".mp4" if "video" in content_type else (".webp" if "webp" in content_type else (".jpg" if "jpeg" in content_type else ".png"))
                    safe_name += ext
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", content_type)
                if raw_len.isdigit():
                    self.send_header("Content-Length", raw_len)
                self.send_header("Content-Disposition", f'attachment; filename="{safe_name}"')
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                streamed = 0
                max_bytes = 320 * 1024 * 1024
                while True:
                    chunk = upstream.read(512 * 1024)
                    if not chunk:
                        break
                    streamed += len(chunk)
                    if streamed > max_bytes:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            return
        except (OSError, ValueError, HTTPError, URLError, socket.gaierror) as exc:
            self.send_error(HTTPStatus.BAD_GATEWAY, str(exc)[:200])

    def gallery_archive_response(self, payload: dict[str, Any]) -> None:
        archive_path: Path | None = None
        try:
            archive_path, count = self.server.gallery.archive(payload)
            size = archive_path.stat().st_size
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", f'attachment; filename="klong-studio-{count}.zip"')
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            with archive_path.open("rb") as handle:
                while chunk := handle.read(1024 * 1024):
                    self.wfile.write(chunk)
        finally:
            if archive_path:
                archive_path.unlink(missing_ok=True)

    def do_GET(self) -> None:
        if not self.allowed_host():
            self.send_error(HTTPStatus.FORBIDDEN); return
        parsed_path = urlparse(self.path)
        if parsed_path.path == "/api/health":
            self.json_response({"ok": True, "version": current_version(), "mode": "local"}); return
        if parsed_path.path == "/api/token":
            sec_site = self.headers.get("Sec-Fetch-Site", "").lower()
            origin = self.headers.get("Origin", "").lower()
            if sec_site and sec_site not in {"same-origin", "none"}:
                self.json_response({"error": "cross-site forbidden"}, HTTPStatus.FORBIDDEN); return
            if origin and urlparse(origin).hostname not in {"127.0.0.1", "localhost", "::1"}:
                self.json_response({"error": "origin forbidden"}, HTTPStatus.FORBIDDEN); return
            self.json_response({"token": self.server.token}); return
        if parsed_path.path == "/api/catalog":
            q_params = parse_qs(parsed_path.query)
            q_base = clean(q_params.get("base_url", [""])[0])
            q_force = q_params.get("refresh", ["0"])[0] == "1"
            self.json_response(self.server.catalog_snapshot(base_url=q_base or None, force=q_force)); return
        if parsed_path.path == "/api/system/update":
            try:
                self.json_response(fetch_latest_tag())
            except Exception as exc:
                self.json_response({"error": str(exc)}, HTTPStatus.BAD_GATEWAY)
            return
        if parsed_path.path == "/api/agent/runtimes":
            force = parse_qs(parsed_path.query).get("refresh", ["0"])[0] == "1"
            self.json_response({
                "runtimes": self.server.agent.list_runtimes(force=force),
                "setup_prompts": self.server.agent.setup_prompts(),
            }); return
        if parsed_path.path == "/api/agent/sessions":
            self.json_response(self.server.agent.list_sessions()); return
        if parsed_path.path.startswith("/api/agent/sessions/"):
            sid = parsed_path.path.rsplit("/", 1)[-1]
            session = self.server.agent.get_session(sid)
            self.json_response(session or {"error": "session not found"}, 200 if session else 404); return
        if parsed_path.path == "/api/library":
            self.json_response(self.server.library.snapshot()); return
        if parsed_path.path == "/api/projects":
            self.json_response(self.server.gallery.projects_snapshot()); return
        if parsed_path.path == "/api/settings":
            self.json_response(self.server.settings.snapshot()); return
        if parsed_path.path == "/api/storage":
            self.json_response(self.server.storage_snapshot()); return
        if parsed_path.path == "/api/prompts":
            query = parse_qs(parsed_path.query)
            try:
                offset = int(query.get("offset", ["0"])[0])
                limit = int(query.get("limit", ["24"])[0])
                self.json_response(self.server.library.page(
                    offset,
                    limit,
                    query.get("keyword", [""])[0],
                    query.get("source", [""])[0],
                    query.get("category", [""])[0],
                ))
            except (TypeError, ValueError) as exc:
                self.json_response({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
            return
        if parsed_path.path == "/api/download-remote":
            query = parse_qs(parsed_path.query)
            remote_u = clean(query.get("url", [""])[0])
            fname = clean(query.get("name", ["klong-media"])[0])
            if not remote_u:
                self.send_error(HTTPStatus.BAD_REQUEST, "missing url"); return
            self.remote_download_response(remote_u, fname); return
        if parsed_path.path == "/api/preview":
            item_id = clean(parse_qs(parsed_path.query).get("id", [""])[0])
            if not item_id:
                self.send_error(HTTPStatus.BAD_REQUEST, "missing prompt id"); return
            self.preview_response(item_id); return
        if parsed_path.path == "/api/gallery":
            query = parse_qs(parsed_path.query)
            try:
                self.json_response(self.server.gallery.page(
                    int(query.get("offset", ["0"])[0]),
                    int(query.get("limit", ["24"])[0]),
                    query.get("keyword", [""])[0],
                    query.get("sort", ["created_desc"])[0],
                    query.get("media_type", ["all"])[0],
                    query.get("project_id", ["all"])[0],
                    query.get("starred", ["0"])[0] in {"1", "true"},
                ))
            except (TypeError, ValueError) as exc:
                self.json_response({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
            return
        if parsed_path.path in {"/api/gallery/image", "/api/gallery/media"}:
            query = parse_qs(parsed_path.query)
            image_id = clean(query.get("id", [""])[0])
            if not image_id:
                self.send_error(HTTPStatus.BAD_REQUEST, "missing media id"); return
            self.gallery_image_response(
                image_id,
                query.get("download", ["0"])[0] == "1",
            ); return
        if parsed_path.path == "/api/jobs":
            query = parse_qs(parsed_path.query)
            try:
                self.json_response(self.server.jobs.history(
                    int(query.get("limit", ["50"])[0]),
                    query.get("media_type", ["all"])[0],
                    query.get("project_id", ["all"])[0],
                ))
            except (TypeError, ValueError) as exc:
                self.json_response({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
            return
        if parsed_path.path.startswith("/api/jobs/"):
            job = self.server.jobs.get(parsed_path.path.rsplit("/", 1)[-1]); self.json_response(job or {"error": "job not found"}, 200 if job else 404); return
        if parsed_path.path.startswith("/api/"):
            self.json_response({"error": "not found"}, 404); return
        path = "index.html" if parsed_path.path in {"/", "/index.html"} else parsed_path.path.lstrip("/")
        target = (ASSET_DIR / path).resolve()
        if ASSET_DIR.resolve() not in target.parents and target != ASSET_DIR.resolve():
            self.send_error(HTTPStatus.FORBIDDEN); return
        try:
            body = target.read_bytes()
            if target.name == "index.html":
                body = body.replace(b"__KLONG_TOKEN__", self.server.token.encode())
            self.send_response(200); self.send_header("Content-Type", (mimetypes.guess_type(target.name)[0] or "application/octet-stream") + ("; charset=utf-8" if target.suffix in {".html", ".css", ".js"} else "")); self.send_header("Content-Length", str(len(body))); self.send_header("Cache-Control", "no-store"); self.send_header("X-Content-Type-Options", "nosniff"); self.end_headers(); self.wfile.write(body)
        except OSError:
            self.send_error(HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:
        if not self.allowed_host():
            self.json_response({"error": "forbidden host", "code": "FORBIDDEN_HOST"}, HTTPStatus.FORBIDDEN); return
        if not secrets.compare_digest(self.headers.get("X-Klong-Token", ""), self.server.token):
            self.json_response({"error": "本地会话令牌已更新，正在同步，请重试", "code": "TOKEN_EXPIRED"}, HTTPStatus.FORBIDDEN); return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > MAX_BODY_BYTES:
                raise ValueError("request body too large")
            payload = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(payload, dict):
                raise ValueError("request body must be a JSON object")
            path = urlparse(self.path).path
            if path == "/api/refresh":
                self.server.library.load()
                self.json_response({"accepted": True}); return
            if path == "/api/library/unlock":
                self.json_response(self.server.library.unlock_via_chat(self.server.settings, payload)); return
            if path == "/api/projects":
                self.json_response(self.server.gallery.mutate_projects(payload)); return
            if path == "/api/catalog/sync":
                self.json_response(self.server.catalog_snapshot(force=True)); return
            if path == "/api/settings/keyring":
                self.json_response(self.server.settings.set_keyring_options(payload)); return
            if path == "/api/system/update":
                if self.server.jobs.has_active_jobs() and not payload.get("force"):
                    raise ValueError("当前有正在执行的生成任务，请等待任务完成后再一键更新")
                self.json_response(perform_update(clean(payload.get("target_version")), schedule_restart=True)); return
            if path == "/api/agent/runtimes":
                self.server.settings.set_cli_agent_paths(payload)
                self.json_response({
                    "runtimes": self.server.agent.list_runtimes(force=True),
                    "setup_prompts": self.server.agent.setup_prompts(),
                }); return
            if path == "/api/agent/runtimes/install":
                self.json_response(self.server.agent.install_runtime(clean(payload.get("engine")))); return
            if path == "/api/agent/chat":
                self.json_response(self.server.agent.send_message(payload), 202); return
            agent_act = re.fullmatch(r"/api/agent/sessions/([A-Za-z0-9_-]{1,80})/(delete|cancel|approve)", path)
            if agent_act:
                sid, act = agent_act.groups()
                if act == "approve":
                    self.json_response(self.server.agent.approve_tool_call(sid, payload)); return
                if act == "cancel":
                    self.json_response(self.server.agent.cancel_session(sid)); return
                self.json_response(self.server.agent.delete_session(sid)); return
            if path == "/api/settings":
                self.json_response(self.server.settings.save(payload)); return
            if path == "/api/settings/test":
                self.json_response(self.server.settings.test(payload)); return
            if path == "/api/storage":
                action = clean(payload.get("action")) or "set"
                if action == "set":
                    self.json_response(self.server.change_output_dir(payload.get("output_dir"))); return
                if action == "reset":
                    self.json_response(self.server.change_output_dir(reset=True)); return
                if action == "pick":
                    selected = choose_output_directory(self.server.gallery.output_dir)
                    self.json_response({**self.server.storage_snapshot(), "selected_path": selected}); return
                if action == "open":
                    open_output_directory(self.server.gallery.output_dir)
                    self.json_response({**self.server.storage_snapshot(), "opened": True}); return
                raise ValueError("unknown storage action")
            if path == "/api/connections":
                self.json_response(self.server.settings.create(payload), HTTPStatus.CREATED); return
            connection_match = re.fullmatch(r"/api/connections/([A-Za-z0-9_-]{1,80})(?:/(activate|delete))?", path)
            if connection_match:
                connection_id, action = connection_match.groups()
                if action == "activate":
                    self.json_response(self.server.settings.activate(connection_id)); return
                if action == "delete":
                    self.json_response(self.server.settings.delete(connection_id)); return
                self.json_response(self.server.settings.update(connection_id, payload)); return
            if path == "/api/jobs":
                created_job = self.server.create_job(payload)
                if payload.get("session_id") and payload.get("replace_job_id"):
                    self.server.agent.replace_session_job(
                        str(payload.get("session_id")),
                        str(payload.get("replace_job_id")),
                        created_job,
                    )
                self.json_response(created_job, 202); return
            job_delete_match = re.fullmatch(r"/api/jobs/([A-Za-z0-9_-]{1,80})/delete", path)
            if job_delete_match:
                self.json_response(self.server.jobs.delete_history(job_delete_match.group(1))); return
            if path == "/api/gallery/upload":
                self.json_response(
                    self.server.gallery.save_uploaded_image(
                        str(payload.get("data_url") or ""),
                        clean(payload.get("name")),
                        clean(payload.get("project_id")),
                    ),
                    HTTPStatus.CREATED,
                )
                return
            if path == "/api/gallery/action":
                self.json_response(self.server.gallery.action(payload)); return
            if path == "/api/gallery/archive":
                self.gallery_archive_response(payload); return
            self.json_response({"error": "not found"}, 404)
        except (BrokenPipeError, ConnectionResetError):
            return
        except (OSError, ValueError, TypeError, json.JSONDecodeError) as exc:
            self.json_response({"error": str(exc)}, 400)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1", choices=("127.0.0.1", "localhost"))
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument(
        "--output-dir",
        default=None,
        help="Gallery and generation directory. Overrides KLONG_OUTPUT_DIR and the saved Studio location.",
    )
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--refresh", action="store_true", help="Refresh all prompt sources even when a cache exists.")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    library = Library()
    settings = Settings()
    storage_state = resolve_output_directory(settings.settings_path, explicit=args.output_dir)
    gallery = Gallery(Path(storage_state["path"]))
    jobs = Jobs(gallery, settings)
    server = AppServer(
        (args.host, args.port),
        library,
        settings,
        gallery,
        jobs,
        load_or_create_studio_token(),
        storage_state,
    )
    threading.Thread(target=server.catalog_snapshot, kwargs={"force": False}, daemon=True).start()
    if not library.items or args.refresh or library.needs_registry_sync():
        threading.Thread(target=library.sync, daemon=True).start()
    url = f"http://{args.host}:{server.server_address[1]}"
    print(f"小恐龙创作工作台: {url}", flush=True)
    print(f"Prompt cache: {CACHE_PATH}", flush=True)
    print(f"Studio assets: {jobs.output_dir}", flush=True)
    if not args.no_browser:
        threading.Timer(0.5, webbrowser.open, args=(url,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在关闭小恐龙创作工作台。")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

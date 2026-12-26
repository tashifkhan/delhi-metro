"""Service for discovering and serving DMRC map assets."""

from __future__ import annotations

import asyncio
import re
import time
from dataclasses import dataclass
from pathlib import PurePosixPath

from clients.frontend import frontend_client
from core.errors import ApiRequestError, UpstreamApiError
from core.upstream_cache import UpstreamCache
from schemas.map_asset import (
    MapAsset,
    MapAssetByFormatResponse,
    MapAssetListResponse,
    MapAssetType,
    MapFamily,
    MapFormat,
)


@dataclass(frozen=True, slots=True)
class _MapPattern:
    """Filename tokens that identify one map family in the frontend build."""

    family: MapFamily
    label: str
    tokens: tuple[str, ...]


_PATTERNS: tuple[_MapPattern, ...] = (
    _MapPattern(
        family=MapFamily.NETWORK,
        label="DMRC Network Map",
        tokens=(
            "dmrc-nmrc-ncrtc-map",
            "dmrc-nmrc-and-ncrtc-map",
            "network-map",
            "dmrc-network-map",
            "mapimg",
        ),
    ),
    _MapPattern(
        family=MapFamily.AIRPORT_EXPRESS,
        label="Airport Express Map",
        tokens=("airport-express",),
    ),
    _MapPattern(
        family=MapFamily.RAPID_METRO,
        label="Rapid Metro Map",
        tokens=("rapid-metro",),
    ),
)

_CACHE_TTL_SECONDS = 15 * 60
# DMRC's full map is a 9 MB JPEG and a 6 MB PDF. The CDN keeps those for a day,
# so only the small previews stay in this process.
_MAX_CACHED_DOWNLOAD_BYTES = 1024 * 1024
_assets = UpstreamCache[MapAssetListResponse](
    ttl=_CACHE_TTL_SECONDS, stale_for=24 * 60 * 60
)
_download_cache: dict[str, tuple[float, bytes, dict[str, str]]] = {}
_cache_lock: asyncio.Lock | None = None
_cache_lock_loop: asyncio.AbstractEventLoop | None = None

_ALLOWED_CONTENT_TYPES: dict[MapAssetType, frozenset[str]] = {
    MapAssetType.IMAGE: frozenset(
        {
            "image/jpeg",
            "image/jpg",
            "image/png",
            "image/svg+xml",
        }
    ),
    MapAssetType.PDF: frozenset({"application/pdf"}),
}


def _get_cache_lock() -> asyncio.Lock:
    """Return a map-cache lock bound to the current event loop."""

    global _cache_lock, _cache_lock_loop

    loop = asyncio.get_running_loop()
    if _cache_lock is None or _cache_lock_loop is not loop:
        _cache_lock = asyncio.Lock()
        _cache_lock_loop = loop
    return _cache_lock


def _pick_file_type(path: str) -> MapAssetType | None:
    ext = PurePosixPath(path).suffix.lower()
    if ext in {".jpg", ".jpeg", ".png", ".svg"}:
        return MapAssetType.IMAGE
    if ext == ".pdf":
        return MapAssetType.PDF
    return None


def _clean_name(path: str) -> str:
    name = PurePosixPath(path).name
    stem = name.rsplit(".", maxsplit=1)[0]
    return stem.replace("-", " ").replace("_", " ").strip()


def _compact(text: str) -> str:
    """Lowercase and drop everything but letters and digits.

    DMRC renames the full map with every revision, for example
    `DMRC-NMRC-and-NCRTC-MAP-10.09.2026.jpg`. Comparing compacted strings
    keeps a changed separator or casing from hiding it behind the preview.
    """

    return re.sub(r"[^a-z0-9]", "", text.lower())


def _matches_token(blob: str, token: str) -> bool:
    return _compact(token) in _compact(blob)


def _stable_rank(path: str) -> int:
    """Rank candidates so the full-resolution map wins over the preview."""

    compact = _compact(path)
    rank = 0
    if "dmrcnmrcncrtcmap" in compact or "dmrcnmrcandncrtcmap" in compact:
        rank -= 100
    if "dmrcnetworkmap" in compact:
        rank -= 80
    if "mapimg" in compact:
        rank += 100
    return rank


async def _discover_map_assets() -> MapAssetListResponse:
    files = await frontend_client.get_asset_files()
    patterns: dict[str, _MapPattern] = {}
    for source_key, source_path in files.items():
        if _pick_file_type(source_path) is None:
            continue
        blob = f"{source_key} {source_path}".lower()
        for pattern in _PATTERNS:
            if any(_matches_token(blob, token) for token in pattern.tokens):
                patterns.setdefault(source_path, pattern)

    heads = await asyncio.gather(*(frontend_client.head(path) for path in patterns))
    assets: list[MapAsset] = []
    for (source_path, pattern), (status, headers, url) in zip(
        patterns.items(), heads, strict=True
    ):
        if status >= 400:
            continue

        file_type = _pick_file_type(source_path)
        size_raw = headers.get("content-length")
        assets.append(
            MapAsset(
                id=(
                    f"{pattern.family.value}:{file_type.value}:"
                    f"{PurePosixPath(source_path).name}"
                ),
                family=pattern.family,
                file_type=file_type,
                display_name=f"{pattern.label} - {_clean_name(source_path)}",
                source_path=source_path,
                url=url,
                content_type=headers.get("content-type"),
                content_length=int(size_raw) if size_raw and size_raw.isdigit() else None,
            )
        )

    assets.sort(
        key=lambda item: (
            item.family.value,
            item.file_type.value,
            _stable_rank(item.source_path),
            -(item.content_length or 0),
            item.source_path,
        )
    )
    return MapAssetListResponse(assets=assets)


async def list_map_assets() -> MapAssetListResponse:
    """Return cached map assets, refreshing metadata at most once per TTL."""

    return await _assets.get(_discover_map_assets)


async def list_map_assets_by_family(
    *,
    family: MapFamily,
    format_filter: MapFormat,
) -> MapAssetListResponse:
    """List map assets filtered by family and file type format."""

    all_assets = await list_map_assets()
    filtered = [asset for asset in all_assets.assets if asset.family == family]
    if format_filter == MapFormat.IMAGE:
        filtered = [a for a in filtered if a.file_type == MapAssetType.IMAGE]
    elif format_filter == MapFormat.PDF:
        filtered = [a for a in filtered if a.file_type == MapAssetType.PDF]
    return MapAssetListResponse(assets=filtered)


async def resolve_primary_assets(family: MapFamily) -> MapAssetByFormatResponse:
    """Resolve the primary image/pdf asset for one map family."""

    assets = await list_map_assets_by_family(
        family=family,
        format_filter=MapFormat.ANY,
    )
    image = next((a for a in assets.assets if a.file_type == MapAssetType.IMAGE), None)
    pdf = next((a for a in assets.assets if a.file_type == MapAssetType.PDF), None)
    return MapAssetByFormatResponse(family=family, image=image, pdf=pdf)


async def resolve_asset_for_family(
    *,
    family: MapFamily,
    format_filter: MapFormat,
) -> MapAsset:
    """Resolve one preferred asset for a family and requested format."""

    if format_filter == MapFormat.ANY:
        assets = await list_map_assets_by_family(
            family=family,
            format_filter=MapFormat.ANY,
        )
        if assets.assets:
            return assets.assets[0]
        raise ApiRequestError(
            message=f"No map assets found for family '{family.value}'",
            status_code=404,
        )

    expected_file_type = (
        MapAssetType.IMAGE if format_filter == MapFormat.IMAGE else MapAssetType.PDF
    )
    assets = await list_map_assets_by_family(
        family=family,
        format_filter=format_filter,
    )
    for asset in assets.assets:
        if asset.file_type == expected_file_type:
            return asset

    raise ApiRequestError(
        message=(
            f"No {format_filter.value} map asset found for family '{family.value}'"
        ),
        status_code=404,
    )


async def get_asset_by_id(asset_id: str) -> MapAsset:
    """Find a discovered asset by stable identifier."""

    assets = await list_map_assets()
    for asset in assets.assets:
        if asset.id == asset_id:
            return asset
    raise ApiRequestError(message=f"Map asset not found: {asset_id}", status_code=404)


async def download_asset(asset: MapAsset) -> tuple[bytes, dict[str, str]]:
    """Download, validate, and briefly cache one bounded map asset."""

    now = time.monotonic()
    cached = _download_cache.get(asset.source_path)
    if cached and now - cached[0] < _CACHE_TTL_SECONDS:
        return cached[1], dict(cached[2])

    async with _get_cache_lock():
        now = time.monotonic()
        for path, item in list(_download_cache.items()):
            if now - item[0] >= _CACHE_TTL_SECONDS:
                _download_cache.pop(path, None)
        cached = _download_cache.get(asset.source_path)
        if cached and now - cached[0] < _CACHE_TTL_SECONDS:
            return cached[1], dict(cached[2])

        content, headers, _url, _status = await frontend_client.get_bytes(
            asset.source_path
        )
        content_type = headers.get("content-type", "").split(";", maxsplit=1)[0].lower()
        if content_type not in _ALLOWED_CONTENT_TYPES[asset.file_type]:
            raise UpstreamApiError(
                f"Unexpected map asset content-type '{content_type or 'missing'}'"
            )

        if len(content) <= _MAX_CACHED_DOWNLOAD_BYTES:
            _download_cache[asset.source_path] = (now, content, dict(headers))
        return content, headers


async def download_asset_by_id(asset_id: str) -> tuple[MapAsset, bytes, dict[str, str]]:
    """Download a map asset by identifier and return metadata + raw bytes."""

    asset = await get_asset_by_id(asset_id)
    content, headers = await download_asset(asset)
    return asset, content, headers

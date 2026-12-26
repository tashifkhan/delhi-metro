"""Service for DMRC metro line resources."""

from __future__ import annotations

from pydantic import TypeAdapter

from clients.dmrc import dmrc_client
from core.upstream_cache import UpstreamCache
from core.validation import validate_with_adapter
from schemas.line import MetroLine, StationLineBadge

_line_adapter = TypeAdapter(list[MetroLine])

# Each line carries its service status, so an old copy is only kept briefly.
_lines = UpstreamCache[list[MetroLine]](ttl=60, stale_for=10 * 60)


async def list_lines() -> list[MetroLine]:
    """Return the DMRC line catalog, at most a minute old while DMRC answers."""

    return list(await _lines.get(_fetch_lines))


async def _fetch_lines() -> list[MetroLine]:
    payload = await dmrc_client.get_json_list("line_list")
    return validate_with_adapter(_line_adapter, payload)


def line_badge(line: MetroLine) -> StationLineBadge:
    """Reduce a full line record to the badge shown next to station names."""

    return StationLineBadge(
        line_id=line.id,
        line_code=line.line_code,
        line_name=line.name,
        line_color=line.line_color,
        primary_color_code=line.primary_color_code,
    )

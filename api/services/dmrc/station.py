"""Service for DMRC station resources."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from urllib.parse import quote

from pydantic import TypeAdapter

from clients.dmrc import dmrc_client
from core.freshness import STATUS_SECONDS
from core.upstream_cache import UpstreamCache
from core.validation import (
    normalize_dmrc_identifier,
    validate_model,
    validate_with_adapter,
)
from schemas.line import StationLineBadge
from schemas.station import (
    StationByLineItem,
    StationDetail,
    StationSearchFilter,
    StationSearchResult,
)
from services.dmrc.line import line_badge, list_lines

_station_search_adapter = TypeAdapter(list[StationSearchResult])
_station_by_line_adapter = TypeAdapter(list[StationByLineItem])

@dataclass(frozen=True, slots=True)
class _Catalog:
    """Every station, and the line badges that search results are missing."""

    stations: list[StationSearchResult]
    badges: dict[str, list[StationLineBadge]]


# Each station carries its status. DMRC has 14 lines, and the spare room is for
# unknown codes, which are also cached.
_line_stations = UpstreamCache[list[StationByLineItem]](
    live=True, ttl=STATUS_SECONDS, maxsize=32
)
# Names, codes and facilities only: no status. Rebuilding it can cost one request
# per line, so an old copy is kept for a day in case DMRC is down.
_catalog = UpstreamCache[_Catalog](ttl=5 * 60, stale_for=24 * 60 * 60)


def normalize_station_code(code: str) -> str:
    """Normalize station codes to DMRC expected format (uppercase, trimmed)."""

    return normalize_dmrc_identifier(code, label="Station code")


async def stations_by_line(line_code: str) -> list[StationByLineItem]:
    """Return the ordered station sequence for one line."""

    code = normalize_dmrc_identifier(line_code, label="Line code")

    async def fetch() -> list[StationByLineItem]:
        payload = await dmrc_client.get_json_list(f"station_by_line/{code}")
        return validate_with_adapter(_station_by_line_adapter, payload)

    return list(await _line_stations.get(fetch, code))


async def get_station_detail(station_code: str) -> StationDetail:
    """Return the detailed station payload for a station code."""

    payload = await dmrc_client.get_json_dict(
        f"station/{normalize_station_code(station_code)}"
    )
    return validate_model(StationDetail, payload)


async def search_stations(
    *,
    query: str,
    search_filter: StationSearchFilter,
) -> list[StationSearchResult]:
    """Return keyword search results, or the full catalog for an empty query."""

    normalized_query = query.strip()
    if not normalized_query:
        return await list_all_stations()

    # Encode the entire value as one path segment. Leaving `/` unescaped would
    # allow a search term containing `../` to change the upstream request path.
    encoded_query = quote(normalized_query, safe="")
    payload = await dmrc_client.get_json_list(
        f"station_by_keyword/{search_filter.value}/{encoded_query}"
    )
    stations = validate_with_adapter(_station_search_adapter, payload)
    return await _with_line_badges(stations)


async def list_all_stations() -> list[StationSearchResult]:
    """Return the full station catalog, sorted by name."""

    return list((await _catalog.get(_fetch_catalog)).stations)


async def _fetch_catalog() -> _Catalog:
    """Fetch and de-duplicate the station catalog across all DMRC lines."""

    lines = await list_lines()
    stations_per_line = await asyncio.gather(
        *(stations_by_line(line.line_code) for line in lines)
    )

    station_by_code: dict[str, StationSearchResult] = {}
    badges_by_code: dict[str, list[StationLineBadge]] = {}
    seen_station_line_pairs: set[tuple[str, str]] = set()

    for line, line_stations in zip(lines, stations_per_line):
        badge = line_badge(line)
        for station in line_stations:
            normalized_code = normalize_station_code(station.station_code)

            pair = (normalized_code, badge.line_code)
            if pair not in seen_station_line_pairs:
                badges_by_code.setdefault(normalized_code, []).append(badge)
                seen_station_line_pairs.add(pair)

            if normalized_code in station_by_code:
                continue

            station_by_code[normalized_code] = StationSearchResult(
                id=station.id,
                station_name=station.station_name,
                station_code=normalized_code,
                station_facility=station.station_facility,
                metro_lines=[],
            )

    for station_code, badges in badges_by_code.items():
        badges.sort(key=lambda item: (item.line_id, item.line_code))
        station = station_by_code.get(station_code)
        if station is None:
            continue
        station_by_code[station_code] = station.model_copy(
            update={"metro_lines": list(badges)}
        )

    stations = sorted(
        station_by_code.values(),
        key=lambda item: (item.station_name.upper(), item.station_code),
    )
    return _Catalog(stations, badges_by_code)


async def _with_line_badges(
    stations: list[StationSearchResult],
) -> list[StationSearchResult]:
    """Attach line badges to search results, which upstream omits."""

    if not stations:
        return stations

    badges_by_code = (await _catalog.get(_fetch_catalog)).badges
    return [
        station.model_copy(
            update={
                "metro_lines": list(
                    badges_by_code.get(
                        normalize_station_code(station.station_code),
                        [],
                    )
                )
            }
        )
        for station in stations
    ]

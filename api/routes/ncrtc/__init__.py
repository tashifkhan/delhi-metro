"""Anonymous Namo Bharat and Meerut Metro passenger routes."""

from collections.abc import Iterable
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from clients.ncrtc import LIVE_TTL
from core.cdn import (
    CATALOG,
    LIVE_STATION,
    MAP_FILE,
    MAP_METADATA,
    NOTICES,
    cdn,
    set_live,
)
from routes.booking import mount_booking
from schemas.line import MetroLine
from schemas.map_asset import (
    MapAsset,
    MapAssetByFormatResponse,
    MapAssetListResponse,
    MapFamily,
    MapFormat,
)
from schemas.notification import NCRTCPassengerNotification, PassengerNotificationDetail
from schemas.planner import MetroNetwork
from schemas.station import StationDetail
from services.ncrtc import catalog, help, live, map_asset, notification, station
from services.ncrtc.catalog import NCRTCStationByLineItem

router = APIRouter(prefix="/ncrtc", tags=["ncrtc"])
mount_booking(router, MetroNetwork.NCRTC)


class SnapshotResponse(BaseModel):
    data: dict[str, Any]
    stale: bool
    fetched_at: datetime


def _cache(response: Response, policy: str, stale: Iterable[bool]) -> None:
    """Apply a CDN policy, unless an operator feed failed.

    Stale answers say so in the body. Cached, they would go on saying it after
    the feed recovered.
    """

    if not any(stale):
        response.headers["Cache-Control"] = policy


@router.get("/lines", dependencies=[cdn(CATALOG)])
async def list_lines() -> list[MetroLine]:
    return list(catalog.LINES)


@router.get("/lines/{line_code}/stations")
async def stations_by_line(
    line_code: str, response: Response
) -> list[NCRTCStationByLineItem]:
    stations = await catalog.search(
        line_code=line_code, response_headers=response.headers
    )
    _cache(response, CATALOG, [response.headers["X-NCRTC-Stale"] == "true"])
    return stations


@router.get("/stations")
@router.get("/stations/search")
async def list_stations(
    response: Response, query: str = ""
) -> list[NCRTCStationByLineItem]:
    stations = await catalog.search(query=query, response_headers=response.headers)
    _cache(response, CATALOG, [response.headers["X-NCRTC-Stale"] == "true"])
    return stations


def _live(response: Response, envelope: dict[str, Any]) -> SnapshotResponse:
    snapshot = SnapshotResponse(**envelope)
    set_live(
        response,
        fetched_at=snapshot.fetched_at,
        stale=snapshot.stale,
        ttl=LIVE_TTL,
    )
    return snapshot


@router.get("/stations/{code}/next-trains")
async def next_trains(code: str, response: Response) -> SnapshotResponse:
    return _live(response, (await live.next_trains(code)).envelope())


@router.get("/stations/{code}")
async def station_detail(code: str, response: Response) -> StationDetail:
    detail = await station.get_station_detail(code)
    _cache(response, LIVE_STATION, [detail.stale, detail.has_parking is None])
    return detail


@router.get("/trains/live")
async def live_trains(response: Response) -> SnapshotResponse:
    return _live(response, (await live.live_trains()).envelope())


@router.get("/parking")
async def live_parking(response: Response) -> SnapshotResponse:
    return _live(response, await live.parking())


@router.get("/help")
async def passenger_help(response: Response) -> SnapshotResponse:
    snapshot = SnapshotResponse(**(await help.passenger_help()))
    _cache(response, CATALOG, [snapshot.stale])
    return snapshot


@router.get("/notifications")
async def notices(response: Response) -> list[NCRTCPassengerNotification]:
    items = await notification.list_notifications()
    _cache(response, NOTICES, (item.stale for item in items))
    return items


@router.get("/notifications/{page_slug}")
async def notice_detail(
    page_slug: str, response: Response
) -> PassengerNotificationDetail:
    detail = await notification.get_notification_detail(page_slug)
    _cache(response, NOTICES, [detail.stale])
    return detail


@router.get("/maps/assets")
async def map_assets(response: Response) -> MapAssetListResponse:
    result = await map_asset.list_map_assets()
    _cache(response, MAP_METADATA, (item.stale for item in result.assets))
    return result


@router.get("/maps/assets/{asset_id}")
async def map_metadata(asset_id: str, response: Response) -> MapAsset:
    asset = await map_asset.get_asset_by_id(asset_id)
    _cache(response, MAP_METADATA, [asset.stale])
    return asset


@router.get("/maps/{family}/assets")
async def family_assets(
    family: MapFamily, response: Response, format: MapFormat = MapFormat.ANY
) -> MapAssetListResponse:
    result = await map_asset.list_map_assets(family, format)
    _cache(response, MAP_METADATA, (item.stale for item in result.assets))
    return result


@router.get("/maps/{family}")
async def primary_maps(
    family: MapFamily, response: Response
) -> MapAssetByFormatResponse:
    result = await map_asset.resolve_primary_assets(family)
    _cache(
        response,
        MAP_METADATA,
        (item.stale for item in (result.image, result.pdf) if item),
    )
    return result


@router.get("/maps/{family}/download", response_class=RedirectResponse, status_code=307)
async def redirect_map(
    family: MapFamily, format: MapFormat = MapFormat.ANY
) -> RedirectResponse:
    asset = await map_asset.resolve_asset_for_family(family, format)
    response = RedirectResponse(
        str(asset.url),
        headers={
            "X-NCRTC-Stale": str(asset.stale).lower(),
            "X-NCRTC-Fetched-At": asset.fetched_at.isoformat(),
        },
    )
    _cache(response, MAP_METADATA, [asset.stale])
    return response


@router.get("/maps/{family}/file", response_class=Response)
async def map_file(family: MapFamily, format: MapFormat = MapFormat.ANY) -> Response:
    asset = await map_asset.resolve_asset_for_family(family, format)
    content, _ = await map_asset.download_asset(asset)
    return Response(
        content,
        media_type=asset.content_type,
        headers={
            "Cache-Control": "public, max-age=86400" if asset.stale else MAP_FILE,
            "Content-Disposition": f'attachment; filename="{asset.id}.{asset.source_path.rsplit(".", 1)[-1]}"',
            "X-Content-Type-Options": "nosniff",
            "X-NCRTC-Stale": str(asset.stale).lower(),
            "X-NCRTC-Fetched-At": asset.fetched_at.isoformat(),
        },
    )

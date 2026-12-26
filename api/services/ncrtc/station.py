"""Normalize station details while retaining NCRTC-specific metadata."""

import asyncio
from dataclasses import replace

from pydantic import BaseModel, ConfigDict, TypeAdapter

from clients.ncrtc import Snapshot, ncrtc_client
from core.errors import UpstreamApiError
from core.freshness import STATUS_SECONDS
from schemas.common import AssetImage, StationFacility
from schemas.station import StationDetail
from services.ncrtc.catalog import (
    JOURNEY,
    NAMO_BHARAT_MEERUT_STOPS,
    STATION_CODES,
    lines_for,
    resolve,
)
from services.ncrtc.live import parking_live


class StationRef(BaseModel):
    code: str


class NumberedPlace(BaseModel):
    model_config = ConfigDict(extra="allow")

    number: int | str
    location: str | None = None
    isOpen: bool | None = None
    hasSpecialAid: bool | None = None
    isPremiumLoungeAvailable: bool | None = None


class RawFacility(BaseModel):
    model_config = ConfigDict(extra="allow")

    name: str
    icon: dict[str, str | None] | None = None


class StationDetails(BaseModel):
    station: StationRef
    about: str | None = None
    stationControlRoom: str | int | None = None
    parkingCharges: dict | None = None
    gates: list[NumberedPlace] | None = None
    platforms: list[NumberedPlace] | None = None
    facilities: list[RawFacility] | None = None
    lift: list[dict] | None = None
    escalator: list[dict] | None = None
    feederBusRouteInfo: list[dict] | None = None
    trainTiming: list[dict] | None = None
    stationLayout: list[dict] | None = None


_station_details = TypeAdapter(list[StationDetails])


def parse_details(payload: object) -> dict[str, StationDetails]:
    rows = _station_details.validate_python(payload)
    indexed = {row.station.code: row for row in rows}
    if not indexed or len(indexed) != len(rows) or not indexed.keys() <= STATION_CODES:
        raise ValueError("Unexpected NCRTC station detail catalog")
    return indexed


# What each list on a station page keeps when its feed is down. Listed by name,
# so a live field the operator adds later isn't kept by accident. Feeder buses
# aren't here: the feed has never had any, so their fields aren't known.
_FIXED_FIELDS = {
    "gates": {"id", "number", "location", "hasSpecialAid"},
    "platforms": {"id", "number", "location", "isPremiumLoungeAvailable"},
    "lift": {"id", "name", "location", "isStretcherLiftAvailable"},
    "escalator": {"id", "name", "location", "directionIndicator"},
    "facilities": {"id", "name", "location", "icon", "hasSpecialAid"},
    "trainTiming": {"id", "time", "day", "direction"},
    "stationLayout": {"id", "level", "displayName", "layout"},
}
# The only lists that say whether something is open. None means unknown.
_OPEN_OR_CLOSED = {"gates", "platforms", "lift", "escalator"}


def _without_live_parts(details: StationDetails) -> StationDetails:
    """A copy with nothing in it that can change during the day."""

    row = details.model_dump(mode="json")
    copy = {key: row[key] for key in ("station", "about", "stationControlRoom")}
    for key, fields in _FIXED_FIELDS.items():
        unknown = {"isOpen": None} if key in _OPEN_OR_CLOSED else {}
        copy[key] = [
            {name: value for name, value in item.items() if name in fields} | unknown
            for item in row[key] or []
        ]
    return StationDetails.model_validate(copy)


# The last good details feed, already without its live parts.
_last_details: Snapshot | None = None


async def _details() -> Snapshot:
    """Details for every station, or the last copy marked stale if that fails."""

    global _last_details
    try:
        snapshot = await ncrtc_client.get(
            f"{JOURNEY}/stations/v2/details",
            parse_details,
            live=True,
            ttl=STATUS_SECONDS,
        )
    except UpstreamApiError:
        if _last_details is None:
            raise
        return _last_details
    if _last_details is None or _last_details.fetched_at != snapshot.fetched_at:
        _last_details = replace(
            snapshot,
            data={code: _without_live_parts(row) for code, row in snapshot.data.items()},
            stale=True,
        )
    return snapshot


async def _parking_or_none() -> Snapshot | None:
    """Parking is an extra on this page, so its feed may fail alone."""

    try:
        return await parking_live()
    except UpstreamApiError:
        return None


async def get_station_detail(code: str) -> StationDetail:
    station = await resolve(code)
    snapshot, parking = await asyncio.gather(_details(), _parking_or_none())
    details = snapshot.data.get(station.code)
    if details is None:
        raise UpstreamApiError(f"NCRTC station details missing for {station.code}")
    row = details.model_dump(mode="json")
    spaces = [
        item
        for item in (parking.data if parking else [])
        if item["station"].get("code") == station.code
    ]
    charges = row.get("parkingCharges") or {}
    facilities = row.get("facilities") or []
    lifts = [
        dict(
            item,
            lift_type=kind,
            description_location=item.get("location"),
            status=item.get("isOpen"),
        )
        for kind, items in (
            ("Lift", row.get("lift")),
            ("Escalator", row.get("escalator")),
        )
        for item in items or []
    ]
    return StationDetail(
        id=station.id,
        station_name=station.name,
        station_code=station.code,
        latitude=station.latitude,
        longitude=station.longitude,
        station_description=row.get("about"),
        mobile=str(row["stationControlRoom"])
        if row.get("stationControlRoom")
        else None,
        interchange=station.code in NAMO_BHARAT_MEERUT_STOPS,
        metro_lines=lines_for(station.code),
        gates=[
            dict(
                item,
                gate_name=f"Gate {item['number']}",
                gate_code=str(item["number"]),
                divyang_friendly=item.get("hasSpecialAid"),
                status=None
                if snapshot.stale
                else "Open"
                if item.get("isOpen")
                else "Closed",
            )
            for item in row.get("gates") or []
        ],
        lifts=lifts,
        platforms=[
            {
                "platform_name": f"Platform {item['number']}",
                "platform_code": str(item["number"]),
                "train_towards": item.get("location"),
            }
            for item in row.get("platforms") or []
        ],
        station_facility=[
            StationFacility(
                name=item["name"],
                class_name="facility",
                image=AssetImage(
                    title=item["name"], file=(item.get("icon") or {}).get("png") or ""
                ),
            )
            for item in facilities
        ],
        stations_facilities=facilities,
        feeder=row.get("feederBusRouteInfo") or [],
        parkings=spaces,
        first_last_train=row.get("trainTiming") or [],
        station_layout=row.get("stationLayout") or [],
        premium_lounges=[
            item
            for item in row.get("platforms") or []
            if item.get("isPremiumLoungeAvailable")
        ],
        parking_charges=charges,
        control_room_phone=str(row["stationControlRoom"])
        if row.get("stationControlRoom")
        else None,
        escalators=[item for item in lifts if item["lift_type"] == "Escalator"],
        has_parking=bool(spaces) if parking else None,
        stale=snapshot.stale or bool(parking and parking.stale),
        fetched_at=parking.fetched_at
        if parking and parking.stale and not snapshot.stale
        else snapshot.fetched_at,
    )

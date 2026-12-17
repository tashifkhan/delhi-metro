"""NCRTC station identities and line membership."""

from pydantic import BaseModel, Field, TypeAdapter

from clients.ncrtc import ncrtc_client
from core.errors import ApiRequestError
from schemas.line import MetroLine, StationLineBadge
from schemas.station import StationByLineItem

JOURNEY = "/commons/journey"
STATION_CODES = frozenset(["Z00", "AS2", *(f"A{i:02}" for i in range(1, 22))])
# Unverified until a full-day frequency capture identifies the stopping pattern.
NAMO_BHARAT_MEERUT_STOPS = frozenset({"A10", "A17", "A21"})
MEERUT_CODES = frozenset(f"A{i:02}" for i in range(10, 22))
LINES = (
    MetroLine(id=1, name="Namo Bharat", line_code="RRTS", line_color="Orange",
              primary_color_code="#E86E25", class_primary="rrts",
              start_station="Sarai Kale Khan", end_station="Modipuram", status="Operational"),
    MetroLine(id=2, name="Meerut Metro", line_code="MRTS", line_color="Blue",
              primary_color_code="#2955A5", class_primary="mrts",
              start_station="Meerut South", end_station="Modipuram", status="Operational"),
)


class Station(BaseModel):
    id: int
    code: str
    name: str = Field(min_length=1)
    order: int
    latitude: float | None = None
    longitude: float | None = None


def parse_stations(payload):
    stations = TypeAdapter(list[Station]).validate_python(payload)
    if len({station.code for station in stations}) != len(stations) or not stations:
        raise ValueError("Empty or duplicate NCRTC station catalog")
    if any(not station.name.strip() for station in stations):
        raise ValueError("NCRTC station catalog is missing names")
    return sorted(stations, key=lambda station: station.order)


async def stations():
    return (await ncrtc_client.get(f"{JOURNEY}/stations", parse_stations, retry=True)).data


async def resolve(code):
    for station in await stations():
        if station.code == code.strip().upper():
            return station
    raise ApiRequestError(f"Unknown NCRTC station '{code}'", 404)


def lines_for(code):
    return list(LINES if code in MEERUT_CODES else LINES[:1])


def station_item(station):
    return StationByLineItem(
        id=station.id, station_code=station.code, station_name=station.name,
        status="Operational", interchange=station.code in NAMO_BHARAT_MEERUT_STOPS,
        metro_lines=[
            StationLineBadge(line_id=line.id, line_code=line.line_code,
                             line_name=line.name, line_color=line.line_color,
                             primary_color_code=line.primary_color_code)
            for line in lines_for(station.code)
        ],
    )


async def search(query="", line_code=None):
    line_code = line_code.upper() if line_code else None
    if line_code and line_code not in {line.line_code for line in LINES}:
        raise ApiRequestError(f"Unknown NCRTC line '{line_code}'", 404)
    query = query.strip().casefold()
    return [
        station_item(station) for station in await stations()
        if (not line_code or line_code in {line.line_code for line in lines_for(station.code)})
        and (query in station.name.casefold() or query in station.code.casefold())
    ]

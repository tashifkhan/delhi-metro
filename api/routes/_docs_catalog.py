"""Every public endpoint as the docs page and the playground describe it.

`tests/test_docs_page.py` compares this list with the app's OpenAPI schema and
checks each example against its response model, so adding, renaming or removing
an endpoint or a parameter fails the suite until this file says the same.

The examples in `_docs_examples.json` are real responses captured on
26 December 2026, with long lists cut to their first item or two.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import NamedTuple
from urllib.parse import quote, urlencode


class Param(NamedTuple):
    name: str
    text: str
    required: bool = False
    # Prefills the playground and the "open live response" link.
    sample: str | None = None


class Endpoint(NamedTuple):
    path: str
    summary: str
    text: str = ""
    path_params: tuple[Param, ...] = ()
    query_params: tuple[Param, ...] = ()
    example: str | None = None
    # Files and redirects: opened in a tab, since a script cannot read them.
    opens_file: bool = False

    @property
    def anchor(self) -> str:
        parts = self.path.removeprefix("/api/").split("/")
        return "-".join(part.strip("{}").replace("_", "-") for part in parts)

    @property
    def sample_url(self) -> str | None:
        """A URL that returns something, or None when it needs a value we can't know."""

        url = self.path
        for param in self.path_params:
            if param.sample is None:
                return None
            url = url.replace("{" + param.name + "}", quote(param.sample, safe=""))
        query = {p.name: p.sample for p in self.query_params if p.sample is not None}
        return f"{url}?{urlencode(query)}" if query else url


class Group(NamedTuple):
    title: str | None
    endpoints: tuple[Endpoint, ...]


FROM = Param("from_station_code", "Station code where the trip starts.", True, "AIIMS")
TO = Param("to_station_code", "Station code where the trip ends.", True, "ASDM")
STRATEGY = Param("strategy", "`least-distance` (default) or `minimum-interchange`.")
JOURNEY_TIME = Param("journey_time", "Departure as an ISO 8601 datetime.")
FAMILY = Param("family", "`network`, `airport-express` or `rapid-metro`.", True, "network")
STREAM = Param("stream", "`true` sends Server-Sent Events (`status`, `error`, `layout`) instead of one JSON body.")


def _format(text: str) -> Param:
    return Param("format", text)


def _map_endpoints(
    network: str,
    operator: str,
    *,
    asset_id: str | None,
    family: Param,
    file_format: Param,
    layout: str | None,
) -> tuple[Endpoint, ...]:
    """The map endpoints, which every operator serves at the same paths."""

    base = f"/api/v1/{network}/maps"
    endpoints = [
        Endpoint(
            f"{base}/{{family}}",
            f"{operator} map, image and PDF",
            "The main image and PDF for one map, with their source URLs. `pdf` is null when the operator publishes none.",
            (family,),
        ),
        Endpoint(
            f"{base}/{{family}}/assets",
            "Every file for one map",
            path_params=(family,),
            query_params=(file_format,),
        ),
        Endpoint(
            f"{base}/{{family}}/download",
            "The operator's own file",
            "On dmrc-rest-api.vercel.app this answers 307 with the operator's URL for the file. "
            "On ncr-metro.tashif.codes the proxy follows that for you and answers 200 with the file. "
            "Opening the vercel.app link in a browser goes to ncr-metro.tashif.codes first, so you get the file there too.",
            (family,),
            (file_format,),
            opens_file=True,
        ),
        Endpoint(
            f"{base}/{{family}}/file",
            "Map file bytes",
            "Sends the file through this API with its content type, for clients that cannot follow a redirect to another host.",
            (family,),
            (file_format,),
            opens_file=True,
        ),
        Endpoint(f"{base}/assets", f"All {operator} map files"),
        Endpoint(
            f"{base}/assets/{{asset_id}}",
            "One map file by id",
            path_params=(Param("asset_id", f"An `id` from `/{network}/maps/assets`.", True, asset_id),),
        ),
    ]
    if layout:
        endpoints.append(
            Endpoint(
                f"{base}/layout",
                "Station positions on the map image",
                layout,
                query_params=(STREAM,),
            )
        )
    return tuple(endpoints)


PLANNER = (
    Group(
        None,
        (
            Endpoint(
                "/api/v2/journeys/plan",
                "Plan a trip",
                "Takes station codes from any of the three operators, in any combination.",
                query_params=(
                    FROM,
                    TO,
                    STRATEGY,
                    Param("journey_time", "Departure as an ISO 8601 datetime in Delhi time. Decides which fare applies. Defaults to now."),
                    Param("exclude_airport_line", "`true` avoids the Airport Express. Only Sarthi can do this. The response field of the same name says whether it was applied."),
                    Param("source", "Ask one upstream, such as `sarthi` or `dmrc`, instead of falling back."),
                    Param("network", "`dmrc` (default), `nmrc` or `ncrtc`. Used only when neither code is recognised."),
                ),
                example="planned_journey",
            ),
        ),
    ),
)

DMRC = (
    Group(
        "Lines and stations",
        (
            Endpoint("/api/v1/dmrc/lines", "All Delhi Metro lines", "Name, colour, both terminals and current status for each line, Rapid Metro and Airport Express included.", example="lines"),
            Endpoint(
                "/api/v1/dmrc/lines/{line_code}/stations",
                "Stations on a line, in order",
                path_params=(Param("line_code", "A `line_code` from `/dmrc/lines`. `LN2` is the Yellow Line.", True, "LN2"),),
                example="line_stations",
            ),
            Endpoint(
                "/api/v1/dmrc/stations/search",
                "Search stations by name",
                query_params=(
                    Param("query", "Part of a station name. Leave it out to get every station.", sample="rajiv"),
                    Param("filter", "`all` (default), `least-distance` or `minimum-interchange`."),
                ),
                example="station_search",
            ),
            Endpoint(
                "/api/v1/dmrc/stations/{station_code}",
                "Station details",
                "Gates, lifts and escalators, platforms, parking, facilities, nearby places, coordinates, opening times and the stations either side.",
                (Param("station_code", "A `station_code` from search. `RCK` is Rajiv Chowk.", True, "RCK"),),
                example="station_detail",
            ),
        ),
    ),
    Group(
        "Fares, routes and train times",
        (
            Endpoint("/api/v1/dmrc/journeys/fare-route", "Fare and route", query_params=(FROM, TO, STRATEGY, JOURNEY_TIME), example="fare_route"),
            Endpoint("/api/v1/dmrc/journeys/fare-route/least-distance", "Fare and route, shortest", query_params=(FROM, TO, JOURNEY_TIME)),
            Endpoint("/api/v1/dmrc/journeys/fare-route/minimum-interchange", "Fare and route, fewest changes", query_params=(FROM, TO, JOURNEY_TIME)),
            Endpoint("/api/v1/dmrc/journeys/first-last-train", "First and last train", query_params=(FROM, TO, STRATEGY), example="first_last_train"),
            Endpoint("/api/v1/dmrc/journeys/first-last-train/least-distance", "First and last train, shortest route", query_params=(FROM, TO)),
            Endpoint("/api/v1/dmrc/journeys/first-last-train/minimum-interchange", "First and last train, fewest changes", query_params=(FROM, TO)),
            Endpoint("/api/v1/dmrc/journeys/complete", "Fare, route and train times in one call", "Everything above for both strategies.", query_params=(FROM, TO, JOURNEY_TIME)),
        ),
    ),
    Group(
        "Notices and tickets",
        (
            Endpoint("/api/v1/dmrc/notifications", "Passenger notices"),
            Endpoint(
                "/api/v1/dmrc/notifications/{page_slug}",
                "One notice in full",
                path_params=(Param("page_slug", "Page slug from the notices list.", True),),
            ),
            Endpoint("/api/v1/dmrc/booking", "Official ticket link", "The operator's WhatsApp ticket line. This API does not sell tickets.", example="booking"),
        ),
    ),
    Group(
        "Maps",
        _map_endpoints(
            "dmrc",
            "Delhi Metro",
            asset_id=None,
            family=FAMILY,
            file_format=_format("`any` (default), `image` or `pdf`."),
            layout="Each station's position as a fraction of the image's width and height. Reading the DMRC map is off by default, so this returns the last saved layout.",
        ),
    ),
)

NMRC = (
    Group(
        "Lines and stations",
        (
            Endpoint("/api/v1/nmrc/lines", "The Aqua Line"),
            Endpoint(
                "/api/v1/nmrc/lines/{line_code}/stations",
                "Aqua Line stations, in order",
                path_params=(Param("line_code", "`AQUA` is the only line.", True, "AQUA"),),
            ),
            Endpoint(
                "/api/v1/nmrc/stations/search",
                "Search stations by name or code",
                query_params=(Param("query", "Part of a name or code. Leave it out to get all of them.", sample="sector"),),
            ),
            Endpoint(
                "/api/v1/nmrc/stations/{station_code}",
                "Station details",
                "Neighbouring stations, platform directions, and the first and last train each way.",
                (Param("station_code", "A code from `NM01` (Noida Sector 51) to `NM21` (Depot).", True, "NM01"),),
            ),
        ),
    ),
    Group(
        "Notices and tickets",
        (
            Endpoint("/api/v1/nmrc/notifications", "Press releases"),
            Endpoint(
                "/api/v1/nmrc/notifications/{page_slug}",
                "One press release",
                path_params=(Param("page_slug", "`link_to_internal_page` from the list.", True),),
            ),
            Endpoint("/api/v1/nmrc/booking", "Official ticket link"),
        ),
    ),
    Group(
        "Maps",
        _map_endpoints(
            "nmrc",
            "Aqua Line",
            asset_id="nmrc-aqua-network-image",
            family=Param("family", "`network` is the only one NMRC publishes.", True, "network"),
            file_format=_format("`any` (default) or `image`. `pdf` is accepted but NMRC has none."),
            layout="Each station's position as a fraction of the image's width and height. When NMRC changes the map, the first request after it can take about a minute. Use `stream=true` to follow along.",
        ),
    ),
)

NCRTC = (
    Group(
        "Lines and stations",
        (
            Endpoint("/api/v1/ncrtc/lines", "Namo Bharat and Meerut Metro"),
            Endpoint(
                "/api/v1/ncrtc/lines/{line_code}/stations",
                "Stations on a line, in order",
                path_params=(Param("line_code", "`RRTS` for Namo Bharat, `MRTS` for Meerut Metro.", True, "RRTS"),),
            ),
            Endpoint("/api/v1/ncrtc/stations", "All stations", "Same data as search.", query_params=(Param("query", "Part of a station name."),)),
            Endpoint("/api/v1/ncrtc/stations/search", "Search stations by name", query_params=(Param("query", "Part of a station name.", sample="anand"),)),
            Endpoint(
                "/api/v1/ncrtc/stations/{code}",
                "Station details",
                "Gates, lifts, platforms, parking charges, feeder buses, and the first and last train each way.",
                (Param("code", "A `station_code` from search. `A02` is Anand Vihar.", True, "A02"),),
            ),
        ),
    ),
    Group(
        "Live trains and parking",
        (
            Endpoint(
                "/api/v1/ncrtc/stations/{code}/next-trains",
                "Next trains at a station",
                "Trains due in the next 30 minutes, with platform and minutes to arrival.",
                (Param("code", "Station code. `A04` is Ghaziabad.", True, "A04"),),
                example="next_trains",
            ),
            Endpoint("/api/v1/ncrtc/trains/live", "Where every train is now"),
            Endpoint("/api/v1/ncrtc/parking", "Free parking spaces and charges"),
        ),
    ),
    Group(
        "Notices, help and tickets",
        (
            Endpoint("/api/v1/ncrtc/notifications", "Passenger notices"),
            Endpoint(
                "/api/v1/ncrtc/notifications/{page_slug}",
                "One notice in full",
                path_params=(Param("page_slug", "`link_to_internal_page` from the list.", True),),
            ),
            Endpoint("/api/v1/ncrtc/help", "Helplines and questions", "NCRTC's contact numbers and its published answers."),
            Endpoint("/api/v1/ncrtc/booking", "Official ticket link", "Links to the Namo Bharat Connect app."),
        ),
    ),
    Group(
        "Maps",
        _map_endpoints(
            "ncrtc",
            "Namo Bharat",
            asset_id="ncrtc-namo-bharat-png",
            family=Param("family", "`network` is the one with files.", True, "network"),
            file_format=_format("`any` (default), `image` or `pdf`."),
            layout=None,
        ),
    ),
)

EXPORT = (
    Group(
        None,
        (
            Endpoint("/api/v1/export/manifest", "What the bundle contains", "Version, size, build time and a hash per section. Compare `version` with your copy before downloading.", example="export_manifest"),
            Endpoint("/api/v1/export", "Download the bundle", "One gzipped JSON file. Send the last `ETag` as `If-None-Match` and an unchanged bundle answers 304.", opens_file=True),
        ),
    ),
)

HEALTH = (Group(None, (Endpoint("/api/v1/health", "Health check", example="health"),)),)

ALL_GROUPS = PLANNER + DMRC + NMRC + NCRTC + EXPORT + HEALTH
ALL_ENDPOINTS: tuple[Endpoint, ...] = tuple(e for group in ALL_GROUPS for e in group.endpoints)

EXAMPLES: dict[str, object] = json.loads(
    Path(__file__).with_name("_docs_examples.json").read_text(encoding="utf-8")
)

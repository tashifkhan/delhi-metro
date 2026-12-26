"""Helpers for checking how old the data a passenger sees can get."""

from __future__ import annotations

import copy
import json
import re
import sys
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import httpx
from fastapi.testclient import TestClient

from core.errors import UpstreamApiError
from main import app
from services.nmrc.catalog import JOURNEY_PATH
from services.nmrc.data import STATIONS

API_ROOT = Path(__file__).parent.parent
FIXTURES = API_ROOT / "tests" / "fixtures"
DELHI = ZoneInfo("Asia/Kolkata")
_DAY = 24 * 60 * 60
_real_monotonic = time.monotonic


def recorded(name: str):
    payload = json.loads((FIXTURES / f"{name}.json").read_text())
    if isinstance(payload, dict) and "data" in payload:
        return payload["data"]
    return payload


class Clock:
    """Stands in for `monotonic`, and for the time of day, in every API module.

    Each clock starts ten days after the last, so nothing cached by an earlier
    test is still fresh.
    """

    _next_start = 1_000_000.0

    def __init__(self, test: unittest.TestCase, wall: datetime | None = None) -> None:
        self.start = self.now = Clock._next_start
        Clock._next_start += 10 * _DAY
        self.wall_start = wall or datetime(2026, 12, 23, 9, 0, tzinfo=DELHI)
        clock = self

        class FakeDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return clock.wall.astimezone(tz)

        for module in list(sys.modules.values()):
            file = getattr(module, "__file__", None) or ""
            if not file.startswith(str(API_ROOT)):
                continue
            held = getattr(module, "monotonic", None)
            if held is _real_monotonic or isinstance(held, Clock):
                self._patch(test, module, "monotonic", self)
        for name in ("services.smart_card", "services.nmrc.journey"):
            self._patch(test, sys.modules[name], "datetime", FakeDatetime)

    @staticmethod
    def _patch(test: unittest.TestCase, module, name: str, value) -> None:
        patcher = patch.object(module, name, value)
        patcher.start()
        test.addCleanup(patcher.stop)

    def __call__(self) -> float:
        return self.now

    @property
    def wall(self) -> datetime:
        return self.wall_start + timedelta(seconds=self.now - self.start)


class Operators:
    """Fake operators. Every live field they return is the time it was read."""

    def __init__(self, test: unittest.TestCase, clock: Clock) -> None:
        self.clock = clock
        self.down: set[str] = set()  # "dmrc", "sarthi", "nmrc", or an NCRTC path.
        self.asked: list[str] = []
        original = httpx.AsyncClient
        for target, replacement in (
            ("clients.dmrc.dmrc_client.get_json_list", self._dmrc),
            ("clients.dmrc.dmrc_client.get_json_dict", self._dmrc),
            ("clients.sarthi.sarthi_client.get_json_dict", self._sarthi),
            ("clients.nmrc.nmrc_client.get_text", self._nmrc_page),
            ("services.nmrc.journey._scrape_journey", self._nmrc_journey),
        ):
            patcher = patch(target, AsyncMock(side_effect=replacement))
            patcher.start()
            test.addCleanup(patcher.stop)
        patcher = patch(
            "clients.ncrtc.httpx.AsyncClient",
            side_effect=lambda **kwargs: original(
                transport=httpx.MockTransport(self._ncrtc), **kwargs
            ),
        )
        patcher.start()
        test.addCleanup(patcher.stop)

    def _ask(self, operator: str, path: str) -> int:
        self.asked.append(f"{operator}:{path}")
        if operator in self.down or path in self.down:
            raise UpstreamApiError(f"{operator} is down", 503)
        return int(self.clock.now)

    async def _dmrc(self, path: str):
        now = self._ask("dmrc", path)
        station = {
            "id": 5,
            "station_name": "Rithala",
            "station_code": "RI",
            "interchange": False,
            "status": str(now),
        }
        if path == "line_list":
            return [
                {
                    "id": 1,
                    "name": "Line 1",
                    "line_color": "Red Line",
                    "line_code": "LN1",
                    "primary_color_code": "#c0282c",
                    "class_primary": "red",
                    "start_station": "RITHALA",
                    "end_station": "SHAHEED STHAL",
                    "status": str(now),
                }
            ]
        if path.startswith("station_by_line/"):
            return [station]
        if path.startswith("station/"):
            return {**station, "lifts": [{"name": "Lift 1", "status": str(now)}]}
        if path.startswith("passengers/notification"):
            return [{"id": 1, "title": str(now), "date": "26 Dec 2026"}]
        if path.startswith("new_fare_with_route/"):
            return {
                "stations": 2,
                "from": "AIIMS",
                "to": "GREEN PARK",
                "total_time": "0:04:00",
                "weekday_fare": now,
                "weekend_fare": now,
                "route": [],
            }
        return {}

    async def _sarthi(self, path: str, *, params=None):
        now = self._ask("sarthi", path)
        payload = copy.deepcopy(recorded("sarthi-aiims-asdm"))
        payload["fare"] = {"normal": now, "special": now}
        payload["applicableFare"] = now
        payload["total_time"] = "30 mins"
        return payload

    async def _nmrc_page(self, path: str, *, params=None) -> str:
        now = self._ask("nmrc", path)
        if path == JOURNEY_PATH:
            options = "".join(
                f'<option value="{item.upstream_id}">{item.name}</option>'
                for item in STATIONS
            )
            return f'<select id="SourceStation">{options}</select>'
        name = path.rsplit("/", 1)[-1]
        return (
            f'<div class="link-card"><a href="/files/{name}.pdf">{now}</a>'
            "<p>Date: <strong>26 Dec 2026</strong></p></div>"
        )

    async def _nmrc_journey(self, origin, destination) -> dict[str, object]:
        now = self._ask("nmrc", "journey")
        return {
            "stops": [],
            "duration_minutes": 6.0,
            "distance_km": 3.4,
            "normal_fare": float(now),
            "special_fare": now - 10.0,
        }

    @staticmethod
    def _ncrtc_notices(now: int) -> list[dict]:
        return [{"code": "a", "title": str(now)}]

    def _ncrtc(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.removeprefix("/commons/journey/").lstrip("/")
        try:
            now = self._ask("ncrtc", path)
        except UpstreamApiError:
            return httpx.Response(503)
        if path == "stations":
            data = recorded("ncrtc-stations")
        elif path == "stations/v2/details":
            data = recorded("ncrtc-station-details")
            for row in data:
                row["lift"] = [{"name": "Lift", "isOpen": True, "location": str(now)}]
                row["platforms"][0]["isPremiumLoungeAvailable"] = True
                # Not in the real feed today, but the schema would let it in.
                for key in ("gates", "platforms", "lift", "facilities", "trainTiming", "stationLayout"):
                    for item in row.get(key) or []:
                        item["status"] = "Open"
                        item["isOpen"] = True
                row["feederBusRouteInfo"] = [{"route": "F1", "status": "Open"}]
        elif path == "parking/v1/live":
            data = [{"station": {"code": "Z00"}, "availability": [], "read_at": now}]
        elif path == "parking/v1/charges":
            data = {"charges": [], "read_at": now}
        elif path == "trains/v3/live":
            data = {"trainsStatus": [], "read_at": now}
        elif path == "trains/v2/frequency":
            data = {"trains": [], "read_at": now}
        elif path == "web/notifications":
            data = self._ncrtc_notices(now)
        elif path in {"app-banners", "statics/news"}:
            data = []
        elif path == "routes/info":
            data = recorded("ncrtc-route-info")
            data[0]["routeInfo"] = [
                row
                for row in data[0]["routeInfo"]
                if int(row["stationInfo"]["code"][1:]) <= 12
            ]
        elif path == "tickets/journey/fare/v3":
            data = recorded("ncrtc-fare-v3-skk-gzb")
            for quote in data["fare"]:
                quote["txnAmount"] = now
        else:
            return httpx.Response(404)
        return httpx.Response(200, json=data)


def directive(header: str, name: str) -> int:
    match = re.search(rf"\b{name}=(\d+)", header)
    return int(match.group(1)) if match else 0


class FakeCdn:
    """Follows the directives Vercel documents, on the test clock."""

    def __init__(self, clock: Clock) -> None:
        self.clock = clock
        self.client = TestClient(app)
        self.held: dict[str, tuple[float, httpx.Response]] = {}

    def get(self, path: str) -> httpx.Response:
        if path not in self.held:
            return self._fetch(path)
        stored_at, response = self.held[path]
        header = response.headers["cache-control"]
        past = self.clock.now - stored_at - directive(header, "s-maxage")
        if past < 0:
            return response
        fetched = self._fetch(path)
        if past < directive(header, "stale-while-revalidate"):
            return response
        if fetched.status_code >= 500 and past < directive(header, "stale-if-error"):
            return response
        return fetched

    def _fetch(self, path: str) -> httpx.Response:
        response = self.client.get(path, follow_redirects=False)
        header = response.headers.get("cache-control", "")
        if response.status_code < 400 and directive(header, "s-maxage"):
            self.held[path] = (self.clock.now, response)
        return response

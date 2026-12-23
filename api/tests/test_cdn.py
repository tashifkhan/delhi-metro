"""Which responses Vercel's CDN may keep, and for how long."""

from __future__ import annotations

import re
import unittest
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from clients.ncrtc import Snapshot
from core import cdn
from core.errors import ApiRequestError, UpstreamApiError
from main import app
from schemas.journey import RouteStrategy
from schemas.line import MetroLine
from schemas.map_layout import LayoutCoverage, LayoutStatus, MapLayout
from schemas.planner import (
    JourneySource,
    MetroNetwork,
    PlannedFare,
    PlannedJourney,
    PlannedStation,
)
from services.ncrtc import catalog as ncrtc_catalog

LINE = MetroLine(
    id=1,
    name="Line 1",
    line_color="Red Line",
    line_code="LN1",
    primary_color_code="#c0282c",
    class_primary="red",
    start_station="RITHALA",
    end_station="SHAHEED STHAL",
    status="Normal Service",
)
PLAN_URL = "/api/v2/journeys/plan?from_station_code=AIIMS&to_station_code=ASDM"


def _plan(**fields: object) -> PlannedJourney:
    return PlannedJourney(
        source=JourneySource.SARTHI,
        strategy=RouteStrategy.LEAST_DISTANCE,
        exclude_airport_line=False,
        origin=PlannedStation(name="AIIMS", code="AIIMS"),
        destination=PlannedStation(name="AKSHARDHAM", code="ASDM"),
        station_count=2,
        total_time="12 min",
        fare=PlannedFare(normal=10),
        **fields,
    )


def _directive(header: str, name: str) -> int:
    match = re.search(rf"{name}=(\d+)", header)
    return int(match.group(1)) if match else 0


class CdnHeaderTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)

    def cache_control(self, path: str, status: int = 200, **kwargs) -> str:
        response = self.client.get(path, follow_redirects=False, **kwargs)
        self.assertEqual(response.status_code, status, response.text)
        return response.headers.get("cache-control", "")

    def stub(self, target: str, **kwargs):
        patcher = patch(target, AsyncMock(**kwargs))
        mock = patcher.start()
        self.addCleanup(patcher.stop)
        return mock

    def test_each_kind_of_response_has_its_policy(self) -> None:
        self.stub("routes.dmrc.lines.list_lines", return_value=[LINE])
        self.stub("routes.dmrc.lines.stations_by_line", return_value=[])
        self.stub("routes.dmrc.stations.search_stations", return_value=[])
        self.stub("routes.dmrc.notifications.list_notifications", return_value=[])
        self.stub("routes.nmrc.stations.search_stations", return_value=[])
        for path, policy in {
            "/api/v1/dmrc/lines": cdn.LINE_STATUS,
            "/api/v1/dmrc/lines/LN1/stations": cdn.STATION,
            "/api/v1/dmrc/stations/search": cdn.CATALOG,
            "/api/v1/dmrc/notifications": cdn.NOTICES,
            "/api/v1/dmrc/booking": cdn.CATALOG,
            "/api/v1/nmrc/lines": cdn.CATALOG,
            "/api/v1/nmrc/stations/search": cdn.CATALOG,
            "/api/v1/nmrc/maps/network": cdn.MAP_METADATA,
            "/api/v1/ncrtc/lines": cdn.CATALOG,
            "/api/v1/export/manifest": cdn.EXPORT_MANIFEST,
        }.items():
            with self.subTest(path):
                self.assertEqual(self.cache_control(path), policy)
        self.assertEqual(
            self.cache_control("/api/v1/nmrc/maps/network/download", 307),
            cdn.MAP_METADATA,
        )

    def test_a_passenger_never_sees_line_status_older_than_five_minutes(self) -> None:
        fresh = _directive(cdn.LINE_STATUS, "s-maxage")
        stale = _directive(cdn.LINE_STATUS, "stale-while-revalidate")
        self.assertLessEqual(fresh + stale, 300)
        self.assertEqual(_directive(cdn.LINE_STATUS, "stale-if-error"), 0)

    def test_errors_are_never_cached(self) -> None:
        lines = self.stub("routes.dmrc.lines.list_lines")
        lines.side_effect = UpstreamApiError("down", 503)
        self.assertNotIn("s-maxage", self.cache_control("/api/v1/dmrc/lines", 502))
        lines.side_effect = ApiRequestError("missing", 404)
        self.assertNotIn("s-maxage", self.cache_control("/api/v1/dmrc/lines", 404))
        self.assertNotIn(
            "s-maxage", self.cache_control("/api/v1/dmrc/lines/../stations", 404)
        )
        self.assertNotIn(
            "s-maxage", self.cache_control("/api/v1/dmrc/lines/a.b/stations", 422)
        )

    def test_canonical_redirect_is_not_cached_for_other_clients(self) -> None:
        header = self.cache_control(
            "/api/v1/dmrc/booking",
            308,
            headers={"host": "dmrc-rest-api.vercel.app", "sec-fetch-mode": "navigate"},
        )
        self.assertNotIn("s-maxage", header)

    def test_plan_is_cached_for_a_minute_unless_it_is_a_fallback(self) -> None:
        planner = self.stub("routes.planner.plan_journey", return_value=_plan())
        self.assertEqual(self.cache_control(PLAN_URL), "public, max-age=0, s-maxage=60")
        planner.return_value = _plan(fallback_reason="Sarthi timed out")
        self.assertEqual(self.cache_control(PLAN_URL), "")

    def test_live_data_is_cached_only_for_what_is_left_of_its_minute(self) -> None:
        trains = self.stub("routes.ncrtc.live.live_trains")

        def snapshot(age: int, stale: bool = False) -> Snapshot:
            return Snapshot({}, datetime.now(UTC) - timedelta(seconds=age), stale)

        path = "/api/v1/ncrtc/trains/live"
        trains.return_value = snapshot(20)
        header = self.cache_control(path)
        self.assertIn(_directive(header, "s-maxage"), (39, 40))
        self.assertNotIn("stale", header)
        trains.return_value = snapshot(60)
        self.assertEqual(self.cache_control(path), "")
        trains.return_value = snapshot(5, stale=True)
        self.assertEqual(self.cache_control(path), "")

    def test_stale_ncrtc_catalog_is_not_cached_even_when_empty(self) -> None:
        path = "/api/v1/ncrtc/stations/search?query=zzz"
        snapshot = Snapshot([], datetime.now(UTC), stale=False)
        with patch.object(
            ncrtc_catalog, "station_snapshot", AsyncMock(return_value=snapshot)
        ):
            self.assertEqual(self.cache_control(path), cdn.CATALOG)
            snapshot.stale = True
            self.assertEqual(self.cache_control(path), "")

    def test_only_a_good_map_layout_is_cached(self) -> None:
        path = "/api/v1/nmrc/maps/layout"
        layout = MapLayout(
            network=MetroNetwork.NMRC,
            status=LayoutStatus.READY,
            coverage=LayoutCoverage(expected=21, found=21),
        )
        resolve = self.stub("routes.map_layout.map_layout.resolve_layout")
        resolve.return_value = layout
        self.assertEqual(self.cache_control(path), cdn.MAP_LAYOUT)
        resolve.return_value = layout.model_copy(update={"detail": "Showing the old one"})
        self.assertEqual(self.cache_control(path), "")

    def test_offline_bundle_stays_out_of_the_cdn(self) -> None:
        self.assertNotIn("s-maxage", self.cache_control("/api/v1/export"))


if __name__ == "__main__":
    unittest.main()

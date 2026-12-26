"""Which responses Vercel's CDN may keep, and for how long."""

from __future__ import annotations

import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from core import cdn, freshness
from core.errors import ApiRequestError, UpstreamApiError
from main import app
from schemas.line import MetroLine
from schemas.map_layout import LayoutCoverage, LayoutStatus, MapLayout
from schemas.planner import MetroNetwork
from tests.data_age import Clock, Operators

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

    def test_every_api_route_declares_a_policy(self) -> None:
        own_header = {"/api/v1/health", "/api/v1/export"}
        for route in app.routes:
            if not route.path.startswith("/api/") or route.path in own_header:
                continue
            declared = [
                item.call.__closure__[0].cell_contents
                for item in route.dependant.dependencies
                if item.call.__qualname__.startswith("cdn.")
            ]
            with self.subTest(route.path):
                self.assertEqual(len(declared), 1)

    def test_each_kind_of_response_has_its_policy(self) -> None:
        self.stub("routes.dmrc.lines.list_lines", return_value=[LINE])
        self.stub("routes.dmrc.lines.stations_by_line", return_value=[])
        self.stub("routes.dmrc.stations.search_stations", return_value=[])
        self.stub("routes.dmrc.notifications.list_notifications", return_value=[])
        self.stub("routes.nmrc.stations.search_stations", return_value=[])
        for path, seconds in {
            "/api/v1/dmrc/lines": 120,
            "/api/v1/dmrc/lines/LN1/stations": 120,
            "/api/v1/dmrc/notifications": 300,
        }.items():
            with self.subTest(path):
                self.assertRegex(
                    self.cache_control(path),
                    rf"^public, max-age=0, s-maxage=({seconds}|{seconds - 1})$",
                )
        for path, policy in {
            "/api/v1/dmrc/stations/search": cdn.CATALOG,
            "/api/v1/dmrc/booking": cdn.CATALOG,
            "/api/v1/nmrc/lines": cdn.CATALOG,
            "/api/v1/nmrc/stations/search": cdn.CATALOG,
            "/api/v1/nmrc/maps/network": cdn.MAP_METADATA,
            "/api/v1/ncrtc/lines": cdn.CATALOG,
            "/api/v1/export/manifest": cdn.EXPORT_MANIFEST,
        }.items():
            with self.subTest(path):
                self.assertEqual(self.cache_control(path), policy.header)
        self.assertEqual(
            self.cache_control("/api/v1/nmrc/maps/network/download", 307),
            cdn.MAP_METADATA.header,
        )

    def test_live_part_shortens_even_a_static_policy(self) -> None:
        async def search(**_: object) -> list:
            freshness.expires_in(30.5)
            return []

        self.stub("routes.dmrc.stations.search_stations", side_effect=search)
        self.assertEqual(
            self.cache_control("/api/v1/dmrc/stations/search"),
            "public, max-age=0, s-maxage=30",
        )

    def test_errors_are_never_cached(self) -> None:
        lines = self.stub("routes.dmrc.lines.list_lines")
        for error, status in (
            (UpstreamApiError("down", 503), 502),
            (ApiRequestError("missing", 404), 404),
        ):
            lines.side_effect = error
            self.assertEqual(self.cache_control("/api/v1/dmrc/lines", status), "no-store")
        self.assertEqual(
            self.cache_control("/api/v1/dmrc/lines/a.b/stations", 422), "no-store"
        )
        self.assertNotIn("s-maxage", self.cache_control("/api/v1/nope", 404))

    def test_canonical_redirect_is_not_cached_for_other_clients(self) -> None:
        header = self.cache_control(
            "/api/v1/dmrc/booking",
            308,
            headers={"host": "dmrc-rest-api.vercel.app", "sec-fetch-mode": "navigate"},
        )
        self.assertNotIn("s-maxage", header)

    def test_stale_ncrtc_catalog_is_not_cached_even_when_empty(self) -> None:
        clock = Clock(self)
        operators = Operators(self, clock)
        path = "/api/v1/ncrtc/stations/search?query=zzz"
        self.assertEqual(self.cache_control(path), cdn.CATALOG.header)
        operators.down = {"stations"}
        clock.now += 86_400
        response = self.client.get(path)
        self.assertEqual(response.headers["x-ncrtc-stale"], "true")
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_only_a_good_map_layout_is_cached(self) -> None:
        path = "/api/v1/nmrc/maps/layout"
        layout = MapLayout(
            network=MetroNetwork.NMRC,
            status=LayoutStatus.READY,
            coverage=LayoutCoverage(expected=21, found=21),
        )
        resolve = self.stub("routes.map_layout.map_layout.resolve_layout")
        resolve.return_value = layout
        self.assertEqual(self.cache_control(path), cdn.MAP_LAYOUT.header)
        resolve.return_value = layout.model_copy(update={"detail": "Showing the old one"})
        self.assertEqual(self.cache_control(path), "no-store")

    def test_map_layout_stream_keeps_its_own_header(self) -> None:
        header = self.cache_control("/api/v1/dmrc/maps/layout?stream=true")
        self.assertEqual(header, "no-cache, no-transform")

    def test_offline_bundle_stays_out_of_the_cdn(self) -> None:
        self.assertNotIn("s-maxage", self.cache_control("/api/v1/export"))


if __name__ == "__main__":
    unittest.main()

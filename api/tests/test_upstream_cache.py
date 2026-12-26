"""The shared upstream cache, and the services that rely on it."""

from __future__ import annotations

import asyncio
import unittest
from unittest.mock import AsyncMock, patch

import httpx

from clients.ncrtc import NCRTCClient
from core import upstream_cache
from core.analytics import AnalyticsMiddleware
from core.errors import UpstreamApiError
from core.http_client import LoopBoundClient
from core.upstream_cache import UpstreamCache
from schemas.map_asset import MapAsset, MapAssetType, MapFamily
from services.dmrc import line, map_asset, station
from services.nmrc import catalog as nmrc_catalog
from services.nmrc.data import STATIONS

LINE = {
    "id": 1,
    "name": "Line 1",
    "line_color": "Red Line",
    "line_code": "LN1",
    "primary_color_code": "#c0282c",
    "class_primary": "red",
    "start_station": "RITHALA",
    "end_station": "SHAHEED STHAL",
    "status": "Normal Service",
}


class Clock:
    """Stands in for `monotonic` so tests don't wait for real TTLs."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class CacheTestCase(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.clock = Clock()
        patcher = patch.object(upstream_cache, "monotonic", self.clock)
        patcher.start()
        self.addCleanup(patcher.stop)


class UpstreamCacheTests(CacheTestCase):
    async def test_value_is_reused_until_the_ttl_ends(self) -> None:
        cache = UpstreamCache[int](ttl=60)
        fetch = AsyncMock(side_effect=[1, 2])
        self.assertEqual([await cache.get(fetch), await cache.get(fetch)], [1, 1])
        self.clock.now += 61
        self.assertEqual(await cache.get(fetch), 2)

    async def test_concurrent_requests_share_one_fetch(self) -> None:
        cache = UpstreamCache[int](ttl=60)

        async def slow() -> int:
            await asyncio.sleep(0.01)
            return 7

        fetch = AsyncMock(side_effect=slow)
        results = await asyncio.gather(*(cache.get(fetch) for _ in range(20)))
        self.assertEqual(results, [7] * 20)
        fetch.assert_awaited_once()

    async def test_one_client_leaving_does_not_fail_the_others(self) -> None:
        cache = UpstreamCache[int](ttl=60)

        async def slow() -> int:
            await asyncio.sleep(0.02)
            return 7

        first = asyncio.create_task(cache.get(slow))
        second = asyncio.create_task(cache.get(slow))
        await asyncio.sleep(0)
        first.cancel()
        self.assertEqual(await second, 7)

    async def test_failed_refresh_serves_the_old_value_and_backs_off(self) -> None:
        cache = UpstreamCache[int](ttl=60, stale_for=600, retry_after=30)
        fetch = AsyncMock(side_effect=[1, UpstreamApiError("down"), 2])
        await cache.get(fetch)

        self.clock.now += 61
        self.assertEqual([await cache.get(fetch) for _ in range(5)], [1] * 5)
        self.assertEqual(fetch.await_count, 2)  # Only one of the five asked.

        self.clock.now += 31
        self.assertEqual(await cache.get(fetch), 2)

    async def test_old_value_expires_even_while_the_upstream_is_down(self) -> None:
        cache = UpstreamCache[int](ttl=60, stale_for=600, retry_after=30)
        fetch = AsyncMock(side_effect=[1, UpstreamApiError("down", 503)])
        await cache.get(fetch)
        self.clock.now += 60 + 601
        with self.assertRaises(UpstreamApiError) as raised:
            await cache.get(fetch)
        self.assertEqual(raised.exception.status_code, 503)

    async def test_failure_without_a_value_is_repeated_without_asking_again(self) -> None:
        cache = UpstreamCache[int](ttl=60, retry_after=30)
        fetch = AsyncMock(side_effect=UpstreamApiError("down", 503))
        for _ in range(3):
            with self.assertRaises(UpstreamApiError) as raised:
                await cache.get(fetch)
            self.assertEqual(raised.exception.message, "down")
            self.assertEqual(raised.exception.status_code, 503)
        self.assertEqual(fetch.await_count, 1)

    async def test_size_is_bounded_and_keeps_recent_keys(self) -> None:
        cache = UpstreamCache[int](ttl=60, maxsize=2)
        for key in ("a", "b", "a", "c"):
            await cache.get(AsyncMock(return_value=1), key)
        self.assertEqual(list(cache._entries), ["a", "c"])


class EventLoopTests(unittest.TestCase):
    """Some runtimes give each request a new event loop."""

    def test_cache_survives_a_loop_that_stopped_mid_fetch(self) -> None:
        cache = UpstreamCache[int](ttl=60)

        async def never() -> int:
            await asyncio.sleep(60)
            return 1

        async def concurrent() -> list[int]:
            fetch = AsyncMock(return_value=2)
            return await asyncio.gather(*(cache.get(fetch) for _ in range(3)))

        # Not `asyncio.run`, which would cancel the fetch and tidy up after it.
        stopped = asyncio.new_event_loop()
        stopped.create_task(cache.get(never))
        stopped.run_until_complete(asyncio.sleep(0.01))
        try:
            self.assertEqual(asyncio.run(concurrent()), [2, 2, 2])
        finally:
            left = asyncio.all_tasks(stopped)
            for task in left:
                task.cancel()
            stopped.run_until_complete(asyncio.gather(*left, return_exceptions=True))
            stopped.close()

    def test_contended_ncrtc_locks_survive_a_new_loop(self) -> None:
        client = NCRTCClient()
        original = httpx.AsyncClient

        async def respond(_: httpx.Request) -> httpx.Response:
            await asyncio.sleep(0.01)
            return httpx.Response(200, json=[1])

        async def contend() -> None:
            await asyncio.gather(
                *(client.get("/x", list, ttl=0) for _ in range(3))
            )

        with patch(
            "clients.ncrtc.httpx.AsyncClient",
            side_effect=lambda **kwargs: original(
                transport=httpx.MockTransport(respond), **kwargs
            ),
        ):
            asyncio.run(contend())
            asyncio.run(contend())

    def test_http_client_is_rebuilt_on_a_new_loop(self) -> None:
        class Client(LoopBoundClient):
            def _build_client(self) -> httpx.AsyncClient:
                return httpx.AsyncClient(verify=False)

        client = Client()

        async def twice() -> httpx.AsyncClient:
            first = await client._get_client()
            self.assertIs(first, await client._get_client())
            return first

        self.assertIsNot(asyncio.run(twice()), asyncio.run(twice()))


class DmrcCatalogTests(CacheTestCase):
    def setUp(self) -> None:
        super().setUp()
        for cache in (line._lines, station._line_stations, station._catalog):
            cache.clear()
            self.addCleanup(cache.clear)

    async def test_station_list_fills_the_line_caches(self) -> None:
        item = {
            "id": 5,
            "station_name": "Rithala",
            "station_code": "RI",
            "interchange": False,
            "status": "Normal Service",
        }

        async def upstream(path: str) -> list[dict]:
            return [LINE] if path == "line_list" else [item]

        with patch.object(
            line.dmrc_client, "get_json_list", AsyncMock(side_effect=upstream)
        ) as request:
            stations = await station.list_all_stations()
            await line.list_lines()
            await station.stations_by_line("ln1")

        self.assertEqual(stations[0].metro_lines[0].line_code, "LN1")
        self.assertEqual(request.await_count, 2)

    async def test_line_status_is_refetched_every_minute(self) -> None:
        delayed = {**LINE, "status": "Delayed"}
        with patch.object(
            line.dmrc_client, "get_json_list", AsyncMock(side_effect=[[LINE], [delayed]])
        ):
            await line.list_lines()
            self.clock.now += 61
            self.assertEqual((await line.list_lines())[0].status, "Delayed")

    async def test_large_maps_are_not_held_in_memory(self) -> None:
        def asset(name: str) -> MapAsset:
            return MapAsset(
                id=name,
                family=MapFamily.NETWORK,
                file_type=MapAssetType.IMAGE,
                display_name=name,
                source_path=f"/static/media/{name}",
                url=f"https://delhimetrorail.com/static/media/{name}",
            )

        async def download(path: str):
            size = 10 if "small" in path else map_asset._MAX_CACHED_DOWNLOAD_BYTES + 1
            return b"x" * size, {"content-type": "image/jpeg"}, path, 200

        with (
            patch.object(map_asset, "_download_cache", {}) as held,
            patch.object(map_asset.frontend_client, "get_bytes", side_effect=download),
        ):
            await map_asset.download_asset(asset("small.jpg"))
            content, _ = await map_asset.download_asset(asset("large.jpg"))
            self.assertGreater(len(content), 1024 * 1024)
            self.assertEqual(list(held), ["/static/media/small.jpg"])


class NmrcCatalogTests(CacheTestCase):
    async def test_outage_uses_checked_in_names_and_waits_before_retrying(self) -> None:
        nmrc_catalog._stations.clear()
        self.addCleanup(nmrc_catalog._stations.clear)
        with patch.object(
            nmrc_catalog.nmrc_client,
            "get_text",
            AsyncMock(side_effect=UpstreamApiError("down")),
        ) as request:
            for _ in range(3):
                self.assertEqual(await nmrc_catalog.get_station_catalog(), STATIONS)
        self.assertEqual(request.await_count, 1)


class SpanExportTests(unittest.IsolatedAsyncioTestCase):
    async def _send(self, outcomes: list[object]) -> int:
        calls = 0

        def respond(_: httpx.Request) -> httpx.Response:
            nonlocal calls
            outcome = outcomes[calls]
            calls += 1
            if isinstance(outcome, Exception):
                raise outcome
            return httpx.Response(200)

        middleware = AnalyticsMiddleware(None, api="test", wait=True)
        middleware.url = "https://otlp.example/v1/traces"
        with patch.object(
            middleware.http,
            "_build_client",
            side_effect=lambda: httpx.AsyncClient(
                transport=httpx.MockTransport(respond)
            ),
        ):
            await middleware._send({})
        return calls

    async def test_span_is_resent_when_a_pooled_connection_has_died(self) -> None:
        self.assertEqual(await self._send([httpx.ReadError("reset"), None]), 2)
        self.assertEqual(
            await self._send([httpx.RemoteProtocolError("closed"), None]), 2
        )

    async def test_timeout_is_not_retried(self) -> None:
        self.assertEqual(await self._send([httpx.ReadTimeout("slow"), None]), 1)


if __name__ == "__main__":
    unittest.main()

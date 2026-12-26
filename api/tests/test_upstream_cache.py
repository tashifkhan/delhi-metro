"""The shared upstream cache, and the services that rely on it."""

from __future__ import annotations

import asyncio
import threading
import unittest
from unittest.mock import AsyncMock, patch

import httpx

from clients.ncrtc import NCRTCClient
from core import freshness
from core.analytics import AnalyticsMiddleware
from core.errors import UpstreamApiError
from core.http_client import LoopBoundClient
from core.upstream_cache import UpstreamCache
from schemas.map_asset import MapAsset, MapAssetType, MapFamily
from services.dmrc import line, map_asset, station
from services.nmrc import catalog as nmrc_catalog
from services.nmrc.data import STATIONS
from tests.data_age import Clock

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


class CacheTestCase(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.clock = Clock(self)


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

    async def test_live_data_cannot_be_given_a_stale_period(self) -> None:
        with self.assertRaises(ValueError):
            UpstreamCache[int](ttl=60, live=True, stale_for=1)

    async def test_live_value_is_an_error_once_it_expires(self) -> None:
        cache = UpstreamCache[int](ttl=60, live=True)
        fetch = AsyncMock(side_effect=[1, UpstreamApiError("down", 503)])
        await cache.get(fetch)
        self.clock.now += 60
        with self.assertRaises(UpstreamApiError):
            await cache.get(fetch)

    async def test_age_counts_from_the_start_of_the_fetch(self) -> None:
        cache = UpstreamCache[int](ttl=60, live=True)

        async def slow() -> int:
            self.clock.now += 25
            return 1

        with freshness.track() as parts:
            await cache.get(slow)
        self.assertEqual(parts.expires_at - self.clock.now, 35)

    async def test_value_is_as_old_as_the_oldest_live_part_inside_it(self) -> None:
        inner = UpstreamCache[int](ttl=60, live=True)
        outer = UpstreamCache[int](ttl=300, live=True)
        await inner.get(AsyncMock(return_value=1))
        self.clock.now += 50

        async def fetch() -> int:
            return await inner.get(AsyncMock(return_value=2))

        self.assertEqual(await outer.get(fetch), 1)
        self.clock.now += 11
        self.assertEqual(await outer.get(fetch), 2)

    async def test_incomplete_value_is_returned_to_all_but_not_kept(self) -> None:
        cache = UpstreamCache[int](ttl=60)

        async def partial() -> int:
            await asyncio.sleep(0)
            freshness.do_not_store()
            return 1

        async def request() -> bool:
            with freshness.track() as parts:
                self.assertEqual(await cache.get(fetch), 1)
            return parts.storable

        fetch = AsyncMock(side_effect=partial)
        self.assertEqual(await asyncio.gather(request(), request()), [False, False])
        fetch.assert_awaited_once()
        await request()
        self.assertEqual(fetch.await_count, 2)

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

    def _finish_older_fetch_last(self, outcome: int | Exception) -> None:
        """Start a fetch on one loop, finish a newer one on another, then it."""

        cache = UpstreamCache[int](ttl=60)
        release = asyncio.Event()

        async def older() -> int:
            await release.wait()
            if isinstance(outcome, Exception):
                raise outcome
            return outcome

        first, second = asyncio.new_event_loop(), asyncio.new_event_loop()
        self.addCleanup(first.close)
        self.addCleanup(second.close)
        waiting = first.create_task(cache.get(older))
        first.run_until_complete(asyncio.sleep(0.01))
        newer = AsyncMock(return_value=2)
        self.assertEqual(second.run_until_complete(cache.get(newer)), 2)

        release.set()
        self.assertEqual(first.run_until_complete(waiting), 2)
        unused = AsyncMock(return_value=3)
        self.assertEqual(second.run_until_complete(cache.read(unused)), (2, False))

    def test_older_fetch_never_replaces_a_newer_one(self) -> None:
        self._finish_older_fetch_last(1)

    def test_older_failure_never_replaces_a_newer_value(self) -> None:
        self._finish_older_fetch_last(UpstreamApiError("timed out"))

    def test_older_success_keeps_the_backoff_of_a_newer_failure(self) -> None:
        clock = Clock(self)
        cache = UpstreamCache[int](ttl=60, live=True, retry_after=90)
        release = asyncio.Event()

        async def older() -> int:
            await release.wait()
            return 1

        first, second = asyncio.new_event_loop(), asyncio.new_event_loop()
        self.addCleanup(first.close)
        self.addCleanup(second.close)
        waiting = first.create_task(cache.get(older))
        first.run_until_complete(asyncio.sleep(0.01))
        failing = AsyncMock(side_effect=UpstreamApiError("down"))
        with self.assertRaises(UpstreamApiError):
            second.run_until_complete(cache.get(failing))
        release.set()
        self.assertEqual(first.run_until_complete(waiting), 1)

        # The value is used while it's fresh, and nobody asks again too soon.
        self.assertEqual(second.run_until_complete(cache.read(failing)), (1, False))
        clock.now += 61
        with self.assertRaises(UpstreamApiError):
            second.run_until_complete(cache.get(failing))
        self.assertEqual(failing.await_count, 1)

    def test_ncrtc_reads_survive_a_new_loop(self) -> None:
        client = NCRTCClient()
        original = httpx.AsyncClient

        async def respond(_: httpx.Request) -> httpx.Response:
            await asyncio.sleep(0.01)
            return httpx.Response(200, json=[1])

        async def contend() -> None:
            await asyncio.gather(*(client.get("/x", list, ttl=0) for _ in range(3)))

        with patch(
            "clients.ncrtc.httpx.AsyncClient",
            side_effect=lambda **kwargs: original(
                transport=httpx.MockTransport(respond), **kwargs
            ),
        ):
            asyncio.run(contend())
            asyncio.run(contend())

    def test_loops_in_two_threads_keep_their_own_http_client(self) -> None:
        class Client(LoopBoundClient):
            def _build_client(self) -> httpx.AsyncClient:
                return httpx.AsyncClient(
                    transport=httpx.MockTransport(lambda _: httpx.Response(200))
                )

        client = Client()
        first_has_client = threading.Event()
        second_is_done = threading.Event()
        results: list[object] = []

        async def first() -> None:
            mine = await client._get_client()
            first_has_client.set()
            await asyncio.to_thread(second_is_done.wait, 5)
            results.append((await mine.get("https://example.test")).status_code)
            results.append(mine is await client._get_client())
            await client.close()

        async def second() -> None:
            await client._get_client()
            await client.close()

        thread = threading.Thread(target=asyncio.run, args=(first(),))
        thread.start()
        first_has_client.wait(5)
        asyncio.run(second())
        second_is_done.set()
        thread.join(5)
        self.assertEqual(results, [200, True])


class DmrcCatalogTests(CacheTestCase):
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

    async def test_retry_leaves_the_shared_client_open_for_other_spans(self) -> None:
        middleware = AnalyticsMiddleware(None, api="test", wait=True)
        middleware.url = "https://otlp.example/v1/traces"
        replies = iter([httpx.ReadError("reset"), None])

        def respond(_: httpx.Request) -> httpx.Response:
            if (outcome := next(replies)) is not None:
                raise outcome
            return httpx.Response(200)

        with patch.object(
            middleware.http,
            "_build_client",
            side_effect=lambda: httpx.AsyncClient(
                transport=httpx.MockTransport(respond)
            ),
        ):
            shared = await middleware.http._get_client()
            await middleware._send({})
            self.assertFalse(shared.is_closed)
            await middleware.http.close()

    async def test_timeout_is_not_retried(self) -> None:
        self.assertEqual(await self._send([httpx.ReadTimeout("slow"), None]), 1)


if __name__ == "__main__":
    unittest.main()

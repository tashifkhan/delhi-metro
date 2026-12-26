"""In-process cache for upstream reads.

- One fetch per key runs at a time, however many requests are waiting for it.
- After a failure the upstream is left alone for `retry_after` seconds, so
  requests during an outage fail fast and don't each wait for the full timeout.
- A value's age counts from when its fetch started.
- `live=True` is for values with a fare, status, parking count or alert. They
  are never served past `ttl`, and `ttl` is all the CDN gets too. Other caches
  may serve the last good value for `stale_for` seconds if a refresh fails.
- A value built from a fallback, or with a part missing, is returned but not kept.

Values are shared between requests. Copy one before changing it.
"""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import Awaitable, Callable, Hashable
from dataclasses import dataclass, replace
from itertools import count
from threading import Lock
from time import monotonic
from typing import NamedTuple

from core import freshness
from core.errors import UpstreamApiError
from core.per_loop import PerLoop

_fetch_numbers = count(1)


@dataclass(frozen=True, slots=True)
class _Entry[T]:
    value: T | None = None
    number: int = 0  # Which fetch produced `value`. Later fetches are higher.
    fresh_until: float = 0.0
    stale_until: float = 0.0
    error: UpstreamApiError | None = None  # Set if the last refresh failed.
    failed: int = 0  # Which fetch that was.
    retry_at: float = 0.0


class Read[T](NamedTuple):
    value: T
    stale: bool


class UpstreamCache[T]:
    def __init__(
        self,
        *,
        ttl: float,
        live: bool = False,
        stale_for: float = 0.0,
        retry_after: float = 30.0,
        maxsize: int = 1,
    ) -> None:
        if live and stale_for:
            raise ValueError("Live data can't be served stale")
        self._ttl = ttl
        self._live = live
        self._stale_for = stale_for
        self._retry_after = retry_after
        self._maxsize = maxsize
        self._entries: OrderedDict[Hashable, _Entry[T]] = OrderedDict()
        self._lock = Lock()  # Event loops in other threads share the entries.
        self._pending: PerLoop[dict[Hashable, asyncio.Task[_Entry[T]]]] = PerLoop(dict)

    async def get(
        self,
        fetch: Callable[[], Awaitable[T]],
        key: Hashable = None,
        *,
        ttl: float | None = None,
    ) -> T:
        """Return the cached value for `key`, calling `fetch` when it is due."""

        return (await self.read(fetch, key, ttl=ttl)).value

    async def read(
        self,
        fetch: Callable[[], Awaitable[T]],
        key: Hashable = None,
        *,
        ttl: float | None = None,
    ) -> Read[T]:
        """Like `get`, and also say whether the value is past its lifetime."""

        entry = self._find(key)
        now = monotonic()
        if entry is None or (now >= entry.fresh_until and now >= entry.retry_at):
            entry = await self._refresh_once(
                fetch, key, self._ttl if ttl is None else ttl
            )

        if entry.error is None or monotonic() < entry.fresh_until:
            if self._live:
                freshness.expires(entry.fresh_until)
            return Read(entry.value, stale=False)  # type: ignore[arg-type]
        freshness.do_not_store()
        if monotonic() < entry.stale_until:
            return Read(entry.value, stale=True)  # type: ignore[arg-type]
        raise UpstreamApiError(entry.error.message, entry.error.status_code)

    async def _refresh_once(
        self, fetch: Callable[[], Awaitable[T]], key: Hashable, ttl: float
    ) -> _Entry[T]:
        pending = self._pending.get()
        task = pending.get(key)
        if task is None:
            task = asyncio.create_task(self._refresh(fetch, key, ttl))
            pending[key] = task

            def finished(done: asyncio.Task[_Entry[T]]) -> None:
                pending.pop(key, None)
                if not done.cancelled():
                    done.exception()  # Every waiter may have gone away.

            task.add_done_callback(finished)
        # Shielded so one client disconnecting doesn't fail the others.
        entry, storable = await asyncio.shield(task)
        if not storable:
            freshness.do_not_store()
        return entry

    async def _refresh(
        self, fetch: Callable[[], Awaitable[T]], key: Hashable, ttl: float
    ) -> tuple[_Entry[T], bool]:
        number = next(_fetch_numbers)
        fresh_until = monotonic() + ttl
        with freshness.track() as parts:
            try:
                value = await fetch()
            except UpstreamApiError as exc:
                return self._store_failure(key, number, exc), True

        if self._live:
            # A value is only as fresh as the oldest live part inside it.
            fresh_until = min(fresh_until, parts.expires_at)
        entry = _Entry(value, number, fresh_until, fresh_until + self._stale_for)
        if not parts.storable:
            return entry, False
        return self._store_value(key, entry), True

    def _find(self, key: Hashable) -> _Entry[T] | None:
        with self._lock:
            if key in self._entries:
                self._entries.move_to_end(key)
            return self._entries.get(key)

    def _store_value(self, key: Hashable, entry: _Entry[T]) -> _Entry[T]:
        with self._lock:
            held = self._entries.get(key)
            if held is not None and held.number > entry.number:
                return held  # A fetch that started later has already finished.
            if held is not None and held.failed > entry.number:
                # A later fetch failed. The value is good, but so is its backoff.
                entry = replace(
                    entry, error=held.error, failed=held.failed, retry_at=held.retry_at
                )
            self._put(key, entry)
            return entry

    def _store_failure(
        self, key: Hashable, number: int, exc: UpstreamApiError
    ) -> _Entry[T]:
        with self._lock:
            held = self._entries.get(key) or _Entry()
            if held.number > number:
                return held
            entry = replace(
                held,
                # A copy, because `exc` keeps every frame it passed through alive.
                error=UpstreamApiError(exc.message, exc.status_code),
                failed=max(held.failed, number),
                retry_at=monotonic() + self._retry_after,
            )
            self._put(key, entry)
            return entry

    def _put(self, key: Hashable, entry: _Entry[T]) -> None:
        self._entries[key] = entry
        self._entries.move_to_end(key)
        while len(self._entries) > self._maxsize:
            self._entries.popitem(last=False)

    def clear(self) -> None:
        """Forget every value and failure. For tests."""

        with self._lock:
            self._entries.clear()

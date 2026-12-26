"""In-process cache for upstream reads.

- One fetch per key runs at a time, however many requests are waiting for it.
- If a refresh fails, the last good value is served for up to `stale_for`
  seconds past its TTL.
- After a failure the upstream is left alone for `retry_after` seconds, so
  requests during an outage don't each wait for the full timeout.

Values are shared between requests. Copy one before changing it.
"""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import Awaitable, Callable, Hashable
from dataclasses import dataclass
from time import monotonic

from core.errors import UpstreamApiError


@dataclass(slots=True)
class _Entry[T]:
    value: T | None = None
    fresh_until: float = 0.0
    stale_until: float = 0.0
    retry_at: float = 0.0
    error: UpstreamApiError | None = None


class UpstreamCache[T]:
    def __init__(
        self,
        *,
        ttl: float,
        stale_for: float = 0.0,
        retry_after: float = 30.0,
        maxsize: int = 1,
    ) -> None:
        self._ttl = ttl
        self._stale_for = stale_for
        self._retry_after = retry_after
        self._maxsize = maxsize
        self._entries: OrderedDict[Hashable, _Entry[T]] = OrderedDict()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._pending: dict[Hashable, asyncio.Task[T]] = {}

    async def get(
        self, fetch: Callable[[], Awaitable[T]], key: Hashable = None
    ) -> T:
        """Return the cached value for `key`, calling `fetch` when it is due."""

        now = monotonic()
        entry = self._entries.get(key)
        if entry is not None:
            if now < entry.fresh_until:
                self._entries.move_to_end(key)
                return entry.value  # type: ignore[return-value]
            if entry.error is not None and now < entry.retry_at:
                if now < entry.stale_until:
                    return entry.value  # type: ignore[return-value]
                raise UpstreamApiError(entry.error.message, entry.error.status_code)

        loop = asyncio.get_running_loop()
        if self._loop is not loop:
            # A task can only be awaited on the loop that created it, and some
            # runtimes give each request a new loop.
            self._loop, self._pending = loop, {}

        pending = self._pending
        task = pending.get(key)
        if task is None:
            task = loop.create_task(self._refresh(fetch, key))
            pending[key] = task

            def finished(done: asyncio.Task[T]) -> None:
                pending.pop(key, None)
                if not done.cancelled():
                    done.exception()  # Every waiter may have gone away.

            task.add_done_callback(finished)
        # Shielded so one client disconnecting doesn't fail the others.
        return await asyncio.shield(task)

    async def _refresh(self, fetch: Callable[[], Awaitable[T]], key: Hashable) -> T:
        try:
            value = await fetch()
        except UpstreamApiError as exc:
            now = monotonic()
            entry = self._entries.get(key) or _Entry()
            entry.error = exc
            entry.retry_at = now + self._retry_after
            self._store(key, entry)
            if now < entry.stale_until:
                return entry.value  # type: ignore[return-value]
            raise

        fresh_until = monotonic() + self._ttl
        self._store(
            key,
            _Entry(value, fresh_until, stale_until=fresh_until + self._stale_for),
        )
        return value

    def _store(self, key: Hashable, entry: _Entry[T]) -> None:
        self._entries[key] = entry
        self._entries.move_to_end(key)
        while len(self._entries) > self._maxsize:
            self._entries.popitem(last=False)

    def clear(self) -> None:
        """Forget every value and failure. For tests."""

        self._entries.clear()

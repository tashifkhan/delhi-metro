"""State that belongs to one event loop.

Locks, tasks and pooled connections only work on the loop that made them, and
some runtimes give each request a new loop, or run several in threads.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from threading import Lock


class PerLoop[T]:
    """One value per event loop. Loops never see or close each other's."""

    def __init__(self, factory: Callable[[], T]) -> None:
        self._factory = factory
        self._values: dict[asyncio.AbstractEventLoop, T] = {}
        self._lock = Lock()

    def get(self) -> T:
        loop = asyncio.get_running_loop()
        with self._lock:
            if loop not in self._values:
                for other in [item for item in self._values if item.is_closed()]:
                    del self._values[other]
                self._values[loop] = self._factory()
            return self._values[loop]

    def pop(self) -> T | None:
        """Take this loop's value away, if it has one."""

        with self._lock:
            return self._values.pop(asyncio.get_running_loop(), None)

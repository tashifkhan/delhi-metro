"""How old the parts of a response are, collected while it is being built.

A stale fare, live status, parking count or alert is worse than an error. So
each of those has one age limit, counted from the moment the operator was asked.
The process and the CDN share it: the CDN only gets what is left.

Caches report here on every read, so a route can't forget one of its parts.
`core.cdn` turns the result into a header.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from math import inf
from time import monotonic
from typing import Any

# Age limits in seconds.
STATUS_SECONDS = 2 * 60  # Line, station, lift and gate status.
NOTICE_SECONDS = 5 * 60
FARE_SECONDS = 5 * 60  # Fares and parking charges.
PLAN_SECONDS = 60  # A v2 plan has clock times and the fare that applies now.


@dataclass(slots=True)
class Freshness:
    """What is known about one response, or one cached value, so far."""

    expires_at: float = inf  # On the `monotonic` clock.
    storable: bool = True
    policy: Any = None  # Set by `core.cdn`.


_current: ContextVar[Freshness | None] = ContextVar("freshness", default=None)


@contextmanager
def track() -> Iterator[Freshness]:
    """Collect reports from everything run inside, tasks included."""

    parts = Freshness()
    token = _current.set(parts)
    try:
        yield parts
    finally:
        _current.reset(token)


def current() -> Freshness | None:
    return _current.get()


def expires(at: float) -> None:
    """Report a live part that must not be shown after `at`."""

    if (parts := _current.get()) is not None:
        parts.expires_at = min(parts.expires_at, at)


def expires_in(seconds: float) -> None:
    expires(monotonic() + seconds)


def do_not_store() -> None:
    """Report a part that is missing, stale, or from a fallback."""

    if (parts := _current.get()) is not None:
        parts.storable = False

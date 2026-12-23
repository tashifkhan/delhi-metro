"""How long Vercel's CDN may keep each kind of response.

Vercel caches a function response only if it carries `s-maxage`. It removes the
CDN directives before replying, so phones and browsers still ask every time.

Each lifetime follows what a passenger would see if the answer were old. Set a
policy on a route with `dependencies=[cdn(POLICY)]`. An error is built by an
exception handler, which never sees these headers, so errors are not cached.
A route that returns its own `Response` has to set the header itself.
"""

from __future__ import annotations

from datetime import UTC, datetime
from functools import lru_cache
from typing import Any

from fastapi import Depends, Response

_MINUTE = 60
_HOUR = 60 * _MINUTE
_DAY = 24 * _HOUR


def _policy(
    fresh: int, *, revalidate: int = 0, on_error: int = 0, browser: int = 0
) -> str:
    """Build a Cache-Control value.

    `fresh` is served as is. For `revalidate` seconds after that the old copy is
    served while the CDN fetches a new one. `on_error` keeps the old copy in use
    if that fetch fails.
    """

    parts = ["public", f"max-age={browser}", f"s-maxage={fresh}"]
    if revalidate:
        parts.append(f"stale-while-revalidate={revalidate}")
    if on_error:
        parts.append(f"stale-if-error={on_error}")
    return ", ".join(parts)


# The DMRC line list drives the app's disruption banner, so it is at most five
# minutes old here. No `on_error`: the app marks its own offline copy as old,
# and a silent "running normally" from the CDN would not be.
LINE_STATUS = _policy(_MINUTE, revalidate=4 * _MINUTE)

# Station pages carry lift and station status.
STATION = _policy(5 * _MINUTE, revalidate=10 * _MINUTE, on_error=_HOUR)

# NCRTC station pages include parking counts that this process keeps for a
# minute, so a count is at most two minutes old.
LIVE_STATION = _policy(_MINUTE)

# Names, codes, order, colours and booking links. These change with a new line.
CATALOG = _policy(_HOUR, revalidate=_DAY, on_error=_DAY)

# Up to fifteen minutes here. NMRC and NCRTC notices are already held for fifteen
# in this process.
NOTICES = _policy(5 * _MINUTE, revalidate=10 * _MINUTE, on_error=_DAY)

# Map URLs contain a build hash and stop working when the operator redeploys.
MAP_METADATA = _policy(15 * _MINUTE, revalidate=15 * _MINUTE, on_error=_DAY)
MAP_FILE = _policy(_DAY, browser=_DAY)
MAP_LAYOUT = _policy(_HOUR, revalidate=_HOUR)

# Published fares, routes and first and last trains for one station pair.
FARE = _policy(5 * _MINUTE)

# A v2 plan has clock times and the fare that applies right now.
PLAN = _policy(_MINUTE)

EXPORT_MANIFEST = _policy(5 * _MINUTE, revalidate=_HOUR, browser=5 * _MINUTE)


@lru_cache
def cdn(policy: str) -> Any:
    """Route dependency that lets the CDN keep a successful response."""

    async def set_header(response: Response) -> None:
        response.headers["Cache-Control"] = policy

    return Depends(set_header)


def set_live(response: Response, *, fetched_at: datetime, stale: bool, ttl: int) -> None:
    """Let the CDN keep live data only until this process would refetch it.

    The passenger never sees data older than `ttl`, with or without the CDN.
    """

    remaining = int(ttl - (datetime.now(UTC) - fetched_at).total_seconds())
    if not stale and remaining > 0:
        response.headers["Cache-Control"] = _policy(remaining)

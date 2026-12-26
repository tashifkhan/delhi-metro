"""How long Vercel's CDN may keep each kind of response.

Vercel caches a function response only if it carries `s-maxage`. It removes the
CDN directives before replying, so phones and browsers still ask every time.

A route declares its policy with `dependencies=[cdn(POLICY)]`, and
`CdnMiddleware` writes the header once the response is built:

- Live answers get what is left of their age limit in `core.freshness`.
- Errors, and answers with a missing, stale or fallback part, get `no-store`.
- Only answers without live fields may be served stale.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from math import inf
from time import monotonic
from typing import Any

from fastapi import Depends
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from core import freshness
from core.freshness import (
    NOTICE_SECONDS,
    PLAN_SECONDS,
    STATUS_SECONDS,
    Freshness,
)

_MINUTE = 60
_HOUR = 60 * _MINUTE
_DAY = 24 * _HOUR


@dataclass(frozen=True, slots=True)
class Live:
    """For a fare, status, parking count or alert. Never served stale."""

    seconds: int  # Counted from the start of the request, or an earlier fetch.


@dataclass(frozen=True, slots=True)
class Static:
    """For data without live fields.

    `fresh` is served as is. For `revalidate` seconds after that the old copy is
    served while the CDN fetches a new one. `on_error` keeps the old copy in use
    if that fetch fails.
    """

    fresh: int
    revalidate: int = 0
    on_error: int = 0
    browser: int = 0

    @property
    def header(self) -> str:
        parts = ["public", f"max-age={self.browser}", f"s-maxage={self.fresh}"]
        if self.revalidate:
            parts.append(f"stale-while-revalidate={self.revalidate}")
        if self.on_error:
            parts.append(f"stale-if-error={self.on_error}")
        return ", ".join(parts)


# DMRC lines, line stations and station pages. v1 routes have a status per stop.
STATUS = Live(STATUS_SECONDS)
NOTICES = Live(NOTICE_SECONDS)
PLAN = Live(PLAN_SECONDS)

# Names, codes, order, colours and booking links. These change with a new line.
CATALOG = Static(_HOUR, revalidate=_DAY, on_error=_DAY)

# Map URLs contain a build hash and stop working when the operator redeploys.
MAP_METADATA = Static(15 * _MINUTE, revalidate=15 * _MINUTE, on_error=_DAY)
MAP_FILE = Static(_DAY, browser=_DAY)
MAP_LAYOUT = Static(_HOUR, revalidate=_HOUR)

EXPORT_MANIFEST = Static(5 * _MINUTE, revalidate=_HOUR, browser=5 * _MINUTE)


@lru_cache
def cdn(policy: Live | Static) -> Any:
    """Route dependency that declares how long the CDN may keep the answer."""

    async def declare() -> None:
        if (parts := freshness.current()) is not None:
            parts.policy = policy

    return Depends(declare)


def _cache_control(parts: Freshness, status: int, started: float) -> str:
    if status >= 400 or not parts.storable:
        return "no-store"
    policy = parts.policy
    if isinstance(policy, Static) and parts.expires_at == inf:
        return policy.header
    limit = policy.fresh if isinstance(policy, Static) else policy.seconds
    left = int(min(started + limit, parts.expires_at) - monotonic())
    return f"public, max-age=0, s-maxage={left}" if left > 0 else "no-store"


class CdnMiddleware:
    """Writes `Cache-Control` on routes that declared a policy.

    A route that sets the header itself keeps its own, as the map layout stream
    and the offline bundle do.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        started = monotonic()
        with freshness.track() as parts:

            async def send_with_policy(message: Message) -> None:
                if message["type"] == "http.response.start" and parts.policy:
                    MutableHeaders(scope=message).setdefault(
                        "Cache-Control",
                        _cache_control(parts, message["status"], started),
                    )
                await send(message)

            await self.app(scope, receive, send_with_policy)

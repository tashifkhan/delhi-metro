"""Anonymous NCRTC reads, cached per resource."""

from dataclasses import dataclass, replace
from datetime import UTC, datetime
from math import inf

import httpx
from pydantic import ValidationError

from core.errors import UpstreamApiError
from core.http_client import ssl_context
from core.upstream_cache import UpstreamCache
from core.upstream_pacing import pace_request

ROOT = "https://namobharat.ncrtc.in"
STATIC_TTL = 86400
LIVE_TTL = 60


@dataclass
class Snapshot:
    data: object
    fetched_at: datetime
    stale: bool = False

    def envelope(self):
        return vars(self)


class NCRTCClient:
    def __init__(self):
        # If a refresh fails, the last copy of a static feed is served and marked
        # stale. A live feed fails instead: the app shows its own saved copy on an
        # error, and doesn't look at the `stale` flag.
        self.static = UpstreamCache[Snapshot](
            ttl=STATIC_TTL, stale_for=inf, retry_after=60, maxsize=1024
        )
        self.live = UpstreamCache[Snapshot](
            ttl=LIVE_TTL, live=True, retry_after=30, maxsize=1024
        )

    async def get(
        self, path, validate, *, params=None, ttl=None, live=False, retry=False
    ):
        """Read one feed. Pass `live=True` for fares, status, counts and alerts."""

        snapshot, stale = await (self.live if live else self.static).read(
            lambda: self._fetch(path, validate, params, attempts=2 if retry else 1),
            (path, tuple(sorted((params or {}).items()))),
            ttl=ttl,
        )
        return replace(snapshot, stale=stale)

    async def _fetch(self, path, validate, params, attempts):
        for _ in range(attempts):
            try:
                async with httpx.AsyncClient(
                    base_url=ROOT,
                    timeout=15,
                    verify=ssl_context(),
                    headers={
                        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
                        "Accept-Language": "en",
                        "Accept": "application/json",
                    },
                ) as client:
                    await pace_request()
                    response = await client.get(path, params=params)
                    response.raise_for_status()
                    payload = response.json()
                if isinstance(payload, dict) and "data" in payload:
                    if payload.get("status", 200) not in (200, "200", "SUCCESS"):
                        raise ValueError("Unexpected NCRTC envelope status")
                    payload = payload["data"]
                return Snapshot(validate(payload), datetime.now(UTC))
            except (
                httpx.HTTPError,
                ValidationError,
                ValueError,
                KeyError,
                TypeError,
            ) as exc:
                failure = exc
        raise UpstreamApiError(f"NCRTC {path} returned no usable data") from failure


ncrtc_client = NCRTCClient()

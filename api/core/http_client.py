"""Shared pieces for the outgoing `httpx` clients."""

from __future__ import annotations

import ssl
from functools import lru_cache

import httpx

from core.per_loop import PerLoop


@lru_cache(maxsize=1)
def ssl_context() -> ssl.SSLContext:
    """The TLS settings every client uses.

    httpx parses the whole CA bundle for each client it builds, about 13 ms of
    CPU. Pass this as `verify=` so that happens once per process.
    """

    return httpx.create_ssl_context()


class LoopBoundClient:
    """Owns one `httpx.AsyncClient` per event loop.

    Pooled connections belong to the loop that opened them.
    """

    def __init__(self) -> None:
        self._clients = PerLoop(lambda: self._build_client())

    def _build_client(self) -> httpx.AsyncClient:
        raise NotImplementedError

    async def _get_client(self) -> httpx.AsyncClient:
        """Return the running event loop's client."""

        return self._clients.get()

    async def close(self) -> None:
        """Close the running event loop's client and its connections."""

        if (client := self._clients.pop()) is not None:
            await client.aclose()

"""Shared pieces for the outgoing `httpx` clients."""

from __future__ import annotations

import asyncio
import ssl
from functools import lru_cache

import httpx


@lru_cache(maxsize=1)
def ssl_context() -> ssl.SSLContext:
    """The TLS settings every client uses.

    httpx parses the whole CA bundle for each client it builds, about 13 ms of
    CPU. Pass this as `verify=` so that happens once per process.
    """

    return httpx.create_ssl_context()


class LoopBoundClient:
    """Owns one `httpx.AsyncClient`, rebuilt when the running event loop changes.

    Pooled connections belong to the loop that opened them, and some runtimes
    give each request a new loop.
    """

    def __init__(self) -> None:
        self._client: httpx.AsyncClient | None = None
        self._loop: asyncio.AbstractEventLoop | None = None

    def _build_client(self) -> httpx.AsyncClient:
        raise NotImplementedError

    async def _get_client(self) -> httpx.AsyncClient:
        """Return a client bound to the running event loop."""

        loop = asyncio.get_running_loop()
        if self._client is not None and self._loop is loop:
            return self._client

        previous = self._client
        self._client = client = self._build_client()
        self._loop = loop
        await self._discard(previous)
        return client

    async def close(self) -> None:
        """Close the client and its pooled connections."""

        client, self._client, self._loop = self._client, None, None
        await self._discard(client)

    @staticmethod
    async def _discard(client: httpx.AsyncClient | None) -> None:
        if client is None:
            return
        try:
            await client.aclose()
        except RuntimeError:
            pass  # Its event loop is already closed.

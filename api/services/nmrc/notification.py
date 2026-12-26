"""NMRC press releases, served as passenger notifications."""

from __future__ import annotations

import asyncio
from html import escape

from clients.nmrc import nmrc_client
from core.config import settings
from core.errors import ApiRequestError, UpstreamApiError
from core.freshness import NOTICE_SECONDS
from core.upstream_cache import UpstreamCache
from schemas.notification import PassengerNotification, PassengerNotificationDetail
from services.nmrc.parsing import parse_press_releases
from services.notification_body import body_blocks

PRESS_RELEASE_PATH = "/Media/Press-Release"
PRESS_ARCHIVE_PATH = "/Media/ArchivePressRelease"

# One entry per page, so a page that is down backs off without taking the other
# with it, and the list is known to be incomplete until it returns.
_pages = UpstreamCache[list[PassengerNotification]](
    live=True, ttl=NOTICE_SECONDS, maxsize=2
)


async def _read_page(path: str) -> list[PassengerNotification]:
    async def fetch() -> list[PassengerNotification]:
        page = await nmrc_client.get_text(path)
        try:
            return parse_press_releases(page)
        except ValueError as exc:
            raise UpstreamApiError(str(exc)) from exc

    return await _pages.get(fetch, path)


async def list_notifications() -> list[PassengerNotification]:
    """Return current and archived press releases, de-duplicated by file URL."""

    # Either page alone is still a useful feed, so one failure is tolerated.
    pages = await asyncio.gather(
        _read_page(PRESS_RELEASE_PATH),
        _read_page(PRESS_ARCHIVE_PATH),
        return_exceptions=True,
    )
    releases: list[PassengerNotification] = []
    for page in pages:
        if isinstance(page, UpstreamApiError):
            continue
        if isinstance(page, BaseException):
            raise page
        releases.extend(page)

    if not releases:
        raise UpstreamApiError("NMRC press releases could not be read")

    return list({item.link_to_outside_url: item for item in releases}.values())


async def get_notification_detail(page_slug: str) -> PassengerNotificationDetail:
    """NMRC publishes a link to the release file in place of an HTML article."""

    for notice in await list_notifications():
        if str(notice.id) == page_slug and notice.link_to_outside_url:
            url = escape(notice.link_to_outside_url, quote=True)
            content = f'<p><a href="{url}">{escape(notice.title)}</a></p>'
            return PassengerNotificationDetail(
                page_id=notice.id, title=notice.title, content=content, page_slug=page_slug,
                body_blocks=body_blocks(content, str(settings.nmrc_base_url)),
            )
    raise ApiRequestError(f"Unknown NMRC notification '{page_slug}'", 404)

"""NMRC passenger notification routes."""

from fastapi import APIRouter

from core.cdn import NOTICES, cdn
from schemas.notification import PassengerNotification, PassengerNotificationDetail
from services.nmrc.notification import get_notification_detail, list_notifications

router = APIRouter(
    prefix="/notifications", tags=["nmrc"], dependencies=[cdn(NOTICES)]
)


@router.get(
    "",
    response_model=list[PassengerNotification],
    summary="List NMRC press releases",
    description=(
        "Returns NMRC press releases from the current and archive pages as "
        "passenger notifications, each linking to its published file."
    ),
)
async def list_notifications_route() -> list[PassengerNotification]:
    """Fetch current and archived NMRC press releases."""

    return await list_notifications()


@router.get("/{page_slug}")
async def notice_detail(page_slug: str) -> PassengerNotificationDetail:
    return await get_notification_detail(page_slug)

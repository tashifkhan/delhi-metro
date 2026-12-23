"""NMRC (Noida Metro) routes, split by domain like the DMRC routes.

Every endpoint returns the same schemas as its DMRC counterpart, so a client
can switch networks without a second response contract.
"""

from fastapi import APIRouter

from routes.booking import mount_booking
from routes.nmrc import lines, maps, notifications, stations
from schemas.planner import MetroNetwork

booking = APIRouter()
mount_booking(booking, MetroNetwork.NMRC)

routers = (
    booking,
    lines.router,
    stations.router,
    notifications.router,
    maps.router,
)

__all__ = ["routers"]

"""DMRC (Delhi Metro) routes, split by domain.

`main.py` mounts each router under the network's prefix; `routes/nmrc/` mirrors
this shape for Noida Metro. They are listed here and not nested in one parent
router because FastAPI rebuilds every route each time a router is included,
which showed up in cold starts.
"""

from fastapi import APIRouter

from routes.booking import mount_booking
from routes.dmrc import journeys, lines, maps, notifications, stations
from schemas.planner import MetroNetwork

booking = APIRouter()
mount_booking(booking, MetroNetwork.DMRC)

routers = (
    booking,
    lines.router,
    stations.router,
    journeys.router,
    notifications.router,
    maps.router,
)

__all__ = ["routers"]

"""Send people who open the vercel.app address in a browser to ncr-metro.tashif.codes.

Only browser page loads are redirected. The Android and iOS apps call
dmrc-rest-api.vercel.app directly, and the Cloudflare Worker behind
ncr-metro.tashif.codes proxies to it, so API calls must keep working here.
A browser marks a page load with `Sec-Fetch-Mode: navigate`; app fetches
don't send it, and the Worker doesn't forward it.
"""

from __future__ import annotations

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import RedirectResponse, Response

CANONICAL = "https://ncr-metro.tashif.codes"
VERCEL_HOSTS = {"dmrc-rest-api.vercel.app", "dmrc-rest-api-tashifkhans-projects.vercel.app"}
# The docs live at the root here but under /api on the canonical site.
DOCS_PATHS = {"/": "/api", "/docs": "/api/docs", "/redoc": "/api/redoc", "/playground": "/api/playground"}


def canonical_url(path: str, query: str) -> str:
    target = DOCS_PATHS.get(path, path)
    return CANONICAL + target + (f"?{query}" if query else "")


class CanonicalHostMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        host = (request.headers.get("host") or "").split(":")[0].lower()
        if (
            host in VERCEL_HOSTS
            and request.method in ("GET", "HEAD")
            and request.headers.get("sec-fetch-mode") == "navigate"
        ):
            return RedirectResponse(canonical_url(request.url.path, request.url.query), status_code=308)
        return await call_next(request)

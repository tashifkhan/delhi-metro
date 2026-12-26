"""Send people who open the vercel.app address in a browser to ncr-metro.tashif.codes.

Only browser page loads are redirected. The Android and iOS apps call
dmrc-rest-api.vercel.app directly, and the Cloudflare Worker behind
ncr-metro.tashif.codes proxies to it, so API calls must keep working here.
A browser marks a page load with `Sec-Fetch-Mode: navigate`; app fetches
don't send it, and the Worker doesn't forward it.

So the same vercel.app address has two answers. Both say `Vary: Sec-Fetch-Mode`,
and the redirect is `no-store`, because a cache that handed it to the app or the
Worker would send them round in a circle.

Only the landing page and the playground belong in search results. Swagger and
ReDoc repeat them, and the rest is JSON, so those responses carry
`X-Robots-Tag: noindex`. robots.txt must not block them instead: a crawler has
to fetch the API to render the app's own pages.
"""

from __future__ import annotations

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import RedirectResponse, Response

CANONICAL = "https://ncr-metro.tashif.codes"
VERCEL_HOSTS = {"dmrc-rest-api.vercel.app", "dmrc-rest-api-tashifkhans-projects.vercel.app"}
# The docs live at the root here but under /api on the canonical site.
DOCS_PATHS = {"/": "/api", "/docs": "/api/docs", "/redoc": "/api/redoc", "/playground": "/api/playground"}
INDEXED_PATHS = {"/", "/playground"}


def canonical_url(path: str, query: str) -> str:
    target = DOCS_PATHS.get(path, path)
    return CANONICAL + target + (f"?{query}" if query else "")


class CanonicalHostMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        host = (request.headers.get("host") or "").split(":")[0].lower()
        redirects_browsers = host in VERCEL_HOSTS and request.method in ("GET", "HEAD")

        if redirects_browsers and request.headers.get("sec-fetch-mode") == "navigate":
            response: Response = RedirectResponse(
                canonical_url(request.url.path, request.url.query),
                status_code=308,
                headers={"Cache-Control": "no-store"},
            )
        else:
            response = await call_next(request)
            if request.url.path not in INDEXED_PATHS:
                response.headers["X-Robots-Tag"] = "noindex"

        if redirects_browsers:
            response.headers.add_vary_header("Sec-Fetch-Mode")
        return response

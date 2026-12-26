"""The API's landing page at `/` and its live playground at `/playground`.

FastAPI's Swagger and ReDoc stay at `/docs` and `/redoc`. The public site is
ncr-metro.tashif.codes, where a Cloudflare Worker serves all four under `/api`
and moves links that start with `/` there. The canonical, Open Graph and
JSON-LD URLs are absolute and always name that site, on every host.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from html import escape
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, Response

from core.canonical import CANONICAL, DOCS_PATHS
from routes._docs_assets import (
    BASE_CSS,
    DOCS_CSS,
    DOCS_JS,
    PLAYGROUND_CSS,
    PLAYGROUND_JS,
)
from routes._docs_catalog import (
    ALL_ENDPOINTS,
    DMRC,
    EXAMPLES,
    EXPORT,
    HEALTH,
    NCRTC,
    NMRC,
    PLANNER,
    Endpoint,
    Group,
    Param,
)

router = APIRouter(tags=["Documentation"])
docs_router = router

REPO_URL = "https://github.com/tashifkhan/delhi-metro"
FDROID_URL = "https://tashif.codes/fdroid"
RELEASES_URL = f"{REPO_URL}/releases/latest"
AUTHOR_URL = "https://tashif.codes"
POSTHOG_PROXY_HOST = "https://eu.i.posthog.com"
# The only headers that cross the analytics proxy. The page shares tashif.codes
# with other sites, so a cookie or a login sent here is not for PostHog to see,
# and PostHog must not set one. Validators such as If-None-Match stay out too:
# a 304 would tell a cache to keep the unreadable script this used to return.
POSTHOG_REQUEST_HEADERS = ("accept", "content-type", "user-agent")
POSTHOG_RESPONSE_HEADERS = ("content-type", "cache-control", "x-content-type-options")

SITE_NAME = "Delhi NCR Metro"
DOCS_URL = CANONICAL + DOCS_PATHS["/"]
PLAYGROUND_URL = CANONICAL + DOCS_PATHS["/playground"]
SOCIAL_IMAGE = f"{CANONICAL}/social/api.png"
SOCIAL_IMAGE_ALT = "Delhi NCR Metro API, over a map of the metro lines it covers"

DOCS_TITLE = "Delhi Metro API: stations, fares and routes as JSON"
DOCS_DESCRIPTION = (
    "Free REST API for Delhi Metro, Noida Metro, Namo Bharat and Meerut Metro. "
    "Stations, fares, routes, train times and maps as JSON. No API key."
)
PLAYGROUND_TITLE = "Delhi Metro API playground: run live requests"
PLAYGROUND_DESCRIPTION = (
    f"Run any of the {len(ALL_ENDPOINTS)} Delhi NCR Metro API endpoints from your browser "
    "and read the live JSON. Plan a trip, look up a station or check the next train."
)

# Browsers keep a page for five minutes and Cloudflare, in front of the public
# site, for ten. Vercel keeps nothing: there these addresses redirect browsers
# (`core/canonical.py`), and its docs do not say whether its cache tells the two
# answers apart by `Sec-Fetch-Mode`.
PAGE_HEADERS = {
    "Cache-Control": "public, max-age=300",
    "CDN-Cache-Control": "public, max-age=600, stale-while-revalidate=86400",
    "Vercel-CDN-Cache-Control": "no-store",
}

# The playground's first button runs these.
CORE_PATHS = (
    "/api/v2/journeys/plan",
    "/api/v1/dmrc/journeys/fare-route",
    "/api/v1/dmrc/journeys/first-last-train",
    "/api/v1/dmrc/stations/{station_code}",
    "/api/v1/nmrc/stations/{station_code}",
    "/api/v1/ncrtc/stations/{code}/next-trains",
)

# Line colours as the API returns them.
RED, YELLOW, PINK, BLUE = "#e53935", "#f6d71a", "#ed91c9", "#3b76c0"
AQUA, ORANGE, GREY = "#00aeef", "#e86e25", "#808080"

_METRO_PATH = (
    "M12 2C7.58 2 4 4.69 4 8v8.5c0 1.38 1.12 2.5 2.5 2.5h1.25l.75 2h1.5l.75-2"
    "h3.5l.75 2h1.5l.75-2H17.5c1.38 0 2.5-1.12 2.5-2.5V8c0-3.31-3.58-6-8-6zm"
    "-4 14.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5"
    " 1.5zm8 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5"
    "-1.5 1.5zM6.5 11V8.5c0-1.93 2.46-3.5 5.5-3.5s5.5 1.57 5.5 3.5V11H6.5z"
)

_ICON = (
    f'<rect width="24" height="24" rx="5" fill="{RED}"/>'
    f'<path transform="translate(3 3) scale(.75)" fill="#050506" d="{_METRO_PATH}"/>'
)
_FAVICON = "data:image/svg+xml," + quote(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">{_ICON}</svg>'
)

# Loads after the page has finished, so analytics never delays it.
_POSTHOG_JS = """addEventListener('load',function(){
!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;void 0!==a?u=e[a]=[]:a="posthog";u.people=u.people||[];u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e};u.people.toString=function(){return u.toString(1)+".people (stub)"};o="capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures getActiveMatchingSurveys getSurveys getNextSurveyStep onSessionId".split(" ");for(n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
posthog.init('phc_xxpoU7jHjt4nKAb4ygdiNwheukaBi7QvoAT4AsrdBcZC',{api_host:'/ph',ui_host:'https://eu.posthog.com',defaults:'2026-05-30'});
});"""


def _rich(text: str) -> str:
    """Escape text and turn `backticks` into code."""

    return re.sub(r"`([^`]+)`", r"<code>\1</code>", escape(text, quote=False))


def _path(path: str) -> str:
    """Dim the shared prefix and mark the parameters, so paths are easy to scan."""

    prefix, rest = re.match(r"(/api/v\d(?:/(?:dmrc|nmrc|ncrtc))?)(.*)", path).groups()
    # A long path breaks before a slash. This has to run before any tag is added.
    rest = rest.replace("/", "<wbr>/")
    return f"<i>{prefix}</i>" + re.sub(r"(\{\w+\})", r"<b>\1</b>", rest)


def _json_block(value: object) -> str:
    body = escape(json.dumps(value, indent=2, ensure_ascii=False), quote=False)
    return f'<div class="code"><pre tabindex="0">{body}</pre></div>'


def _shell(command: str) -> str:
    return f'<div class="code sh"><pre tabindex="0">{escape(command, quote=False)}</pre></div>'


def _params(params: tuple[Param, ...]) -> str:
    rows = "".join(
        f"<dt><code>{p.name}</code>{'<small>required</small>' if p.required else ''}</dt><dd>{_rich(p.text)}</dd>"
        for p in params
    )
    return f'<dl class="ps">{rows}</dl>' if rows else ""


def _summary(endpoint: Endpoint, extra: str = "") -> str:
    return f"<summary><code>{_path(endpoint.path)}</code><span>{_rich(endpoint.summary)}</span>{extra}</summary>"


def _endpoint(endpoint: Endpoint, *, is_open: bool = False) -> str:
    body = f"<p>{_rich(endpoint.text)}</p>" if endpoint.text else ""
    body += _params(endpoint.path_params + endpoint.query_params)
    if endpoint.example:
        body += _json_block(EXAMPLES[endpoint.example])
    if endpoint.sample_url:
        label = "Open the file" if endpoint.opens_file else "Open a live response"
        body += f'<a class="live" rel="nofollow" href="{escape(endpoint.sample_url)}">{label}</a>'
    state = " open" if is_open else ""
    return f'<details class="ep" id="{endpoint.anchor}"{state}>{_summary(endpoint)}<div class="b">{body}</div></details>'


def _groups(groups: tuple[Group, ...]) -> str:
    return "".join(
        '<div class="group">'
        + (f"<h3>{group.title}</h3>" if group.title else "")
        + "".join(_endpoint(e, is_open=len(groups) == len(group.endpoints) == 1) for e in group.endpoints)
        + "</div>"
        for group in groups
    )


def _minutes(clock: str) -> int:
    hours, minutes, seconds = (int(part) for part in clock.split(":"))
    return round(hours * 60 + minutes + seconds / 60)


def _trip_figure() -> str:
    """The sample plan drawn as a line, read from the same response printed below it."""

    plan = EXAMPLES["planned_journey"]
    colors = {"Yellow Line": YELLOW, "Pink Line": PINK, "Blue Line": BLUE}
    names = {"DILLI HAAT - INA": "Dilli Haat - INA", "MAYUR VIHAR -I": "Mayur Vihar-I", "AKSHARDHAM": "Akshardham"}
    stops = ""
    for leg in plan["legs"]:
        hops = leg["station_count"] - 1
        change = f"<span>{leg['interchange_minutes']:g} min to change</span>" if leg["interchange_minutes"] else ""
        name = names.get(leg["from_station"], leg["from_station"])
        stops += (
            f'<li style="--n:{hops};--c:{colors[leg["line_name"]]}"><strong>{name}</strong>{change}'
            f"<span>{leg['line_name']}, {hops} {'stop' if hops == 1 else 'stops'}, {_minutes(leg['duration'])} min</span></li>"
        )
    end = plan["destination"]["name"]
    stops += f"<li><strong>{names.get(end, end)}</strong></li>"
    fare = plan["fare"]
    facts = (
        ("Time", f"{_minutes(plan['total_time'])} min"),
        ("Stations", str(plan["station_count"])),
        ("Fare", f"&#8377;{fare['normal']:g}"),
        ("Sundays and holidays", f"&#8377;{fare['special']:g}"),
    )
    path, _, query = PLANNER[0].endpoints[0].sample_url.partition("?")
    return (
        f'<figure class="trip" style="margin-inline:0"><a class="q" rel="nofollow" href="{path}?{escape(query)}">'
        f"<b>GET</b> {path}?<wbr>{escape(query)}</a><ol>{stops}</ol>"
        f"<dl>{''.join(f'<div><dt>{k}</dt><dd>{v}</dd></div>' for k, v in facts)}</dl>"
        "<figcaption>One request, drawn from the response it returned on 26 December 2026.</figcaption></figure>"
    )


def _head(*, title: str, description: str, url: str, css: str, graph: list[dict]) -> str:
    # `<` is escaped so no string inside the JSON can close the script element.
    ld = json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False).replace("<", "\\u003c")
    title, description = escape(title), escape(description)
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f'<title>{title}</title><meta name="description" content="{description}">'
        f'<link rel="canonical" href="{url}"><link rel="icon" type="image/svg+xml" href="{_FAVICON}">'
        '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme:light)">'
        '<meta name="theme-color" content="#000000" media="(prefers-color-scheme:dark)">'
        '<meta property="og:type" content="website">'
        f'<meta property="og:site_name" content="{SITE_NAME}"><meta property="og:url" content="{url}">'
        f'<meta property="og:title" content="{title}"><meta property="og:description" content="{description}">'
        f'<meta property="og:image" content="{SOCIAL_IMAGE}"><meta property="og:image:width" content="1200">'
        f'<meta property="og:image:height" content="630"><meta property="og:image:alt" content="{SOCIAL_IMAGE_ALT}">'
        '<meta name="twitter:card" content="summary_large_image">'
        f'<script type="application/ld+json">{ld}</script><style>{BASE_CSS}{css}</style></head>'
    )


def _breadcrumbs(*trail: tuple[str, str]) -> dict:
    return {
        "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": i, "name": name, "item": url}
            for i, (name, url) in enumerate(trail, start=1)
        ],
    }


_WEBSITE = {"@type": "WebSite", "@id": f"{CANONICAL}/#website", "name": SITE_NAME, "url": f"{CANONICAL}/"}
_AUTHOR = {"@type": "Person", "name": "Tashif", "url": AUTHOR_URL}


def _top(current: str) -> str:
    def link(href: str, label: str, cls: str = "") -> str:
        here = ' aria-current="page"' if label == current else ""
        return f'<a href="{href}"{cls}{here}>{label}</a>'

    extra = ' class="x"'
    return (
        '<a class="skip" href="#main">Skip to content</a><header class="top"><div>'
        f'<a class="brand" href="/"><svg viewBox="0 0 24 24" aria-hidden="true">{_ICON}</svg>NCR Metro API</a>'
        f'<nav aria-label="API">{link("/", "Docs")}{link("/playground", "Playground")}'
        f'{link("/docs", "OpenAPI", extra)}{link("/redoc", "ReDoc", extra)}'
        f'{link(REPO_URL, "GitHub", extra)}{link(CANONICAL + "/", "App", extra)}</nav></div></header>'
    )


_FOOT = (
    '<footer class="foot"><div><ul>'
    f'<li><a href="{CANONICAL}/">Web app</a></li><li><a href="{FDROID_URL}">Android on F-Droid</a></li>'
    f'<li><a href="{RELEASES_URL}">Android APK</a></li><li><a href="/docs">OpenAPI explorer</a></li>'
    f'<li><a href="/redoc">ReDoc</a></li><li><a href="{REPO_URL}">Source, MIT licence</a></li></ul>'
    "<p>An independent project, not affiliated with DMRC, NMRC or NCRTC. "
    "Check with the operator for current service information.</p></div></footer>"
)


def _stop(anchor: str, title: str, rail: str, body: str) -> str:
    return f'<section class="stop" id="{anchor}" style="--rail:{rail}"><h2>{title}</h2>{body}</section>'


@lru_cache(maxsize=1)
def _docs_html() -> str:
    plan_url = f"{CANONICAL}{PLANNER[0].endpoints[0].sample_url}"
    stops = (
        (
            "quickstart",
            "Quickstart",
            RED,
            "<p>Every endpoint is a <code>GET</code> request and needs no key. Plan a trip:</p>"
            + _shell(f"curl '{plan_url}'")
            + "<p>The planner wants station codes. Search by name to find one:</p>"
            + _shell(f"curl '{CANONICAL}/api/v1/dmrc/stations/search?query=rajiv'")
            + "<p>The API sends no CORS headers, so a web page on another domain has to call it through its own server. "
            'To try things without writing code, use the <a href="/playground">playground</a>.</p>',
        ),
        (
            "versions",
            "Two versions, both current",
            RED,
            "<p><code>/api/v1</code> follows the operators. Delhi Metro is under <code>/dmrc</code>, Noida Metro under "
            "<code>/nmrc</code>, and Namo Bharat with Meerut Metro under <code>/ncrtc</code>. Lines, stations, notices and maps "
            "use the same paths and shapes for all three.</p>"
            "<p><code>/api/v2</code> is the trip planner, which works across all of them.</p>",
        ),
        (
            "planner",
            "Trip planner",
            RED,
            "<p>Delhi Metro trips go to DMRC's Sarthi service first. If it fails, the planner behind DMRC's website answers instead. "
            "<code>source</code> says who answered and <code>fallback_reason</code> says why. Platforms, directions and distances "
            "only come from Sarthi, so they are null in a fallback like the one below.</p>"
            "<p>A trip that changes operator returns <code>source: \"combined\"</code>, a walking leg between the two stations, "
            "and one fare per operator in <code>fare.breakdown</code>. Each operator sells its own ticket.</p>" + _groups(PLANNER),
        ),
        ("dmrc", "Delhi Metro", RED, "<p>From DMRC's website API. Includes Rapid Metro Gurugram and the Airport Express.</p>" + _groups(DMRC)),
        (
            "nmrc",
            "Noida Metro",
            AQUA,
            "<p>The Aqua Line. NMRC has no API, so this reads its public web pages and falls back to tables in the "
            "repository when a page cannot be read.</p>" + _groups(NMRC),
        ),
        (
            "ncrtc",
            "Namo Bharat and Meerut Metro",
            ORANGE,
            "<p>From NCRTC's passenger service. Live endpoints wrap their data with <code>fetched_at</code> and "
            "<code>stale</code>, which is true when NCRTC did not answer and you are reading the last good copy.</p>" + _groups(NCRTC),
        ),
        (
            "export",
            "Offline bundle",
            GREY,
            "<p>Lines, stations, train times, fares, notices and a routing graph for all three operators in one file. "
            "It is what the app downloads to work underground.</p>" + _groups(EXPORT),
        ),
        (
            "errors",
            "Errors",
            GREY,
            "<p>A successful response is the data itself, with no wrapper. Check the status code before you parse anything else.</p>"
            '<dl class="ps"><dt><code>400</code> <code>404</code></dt><dd>The request asked for something that does not exist. '
            "<code>detail</code> says what.</dd><dt><code>422</code></dt><dd>A parameter is missing or malformed. "
            "<code>detail</code> is a list with one entry per problem.</dd><dt><code>502</code></dt><dd>The operator's service failed. "
            "<code>upstream_status_code</code> has the status it returned, when there was one. On ncr-metro.tashif.codes, Cloudflare "
            "replaces the body of a 502 with plain text.</dd></dl>" + _json_block(EXAMPLES["error_404"]),
        ),
        ("health", "Health", GREY, _groups(HEALTH)),
    )
    short = {"versions": "Versions", "ncrtc": "Namo Bharat"}
    nav = "".join(
        f'<li><a href="#{anchor}" style="--rail:{rail}">{short.get(anchor, title)}</a></li>'
        for anchor, title, rail, _ in stops
    )
    graph = [
        _WEBSITE,
        {
            "@type": "WebAPI",
            "@id": f"{DOCS_URL}#api",
            "name": f"{SITE_NAME} API",
            "description": DOCS_DESCRIPTION,
            "url": DOCS_URL,
            "documentation": DOCS_URL,
            "provider": _AUTHOR,
        },
        {
            "@type": "TechArticle",
            "@id": f"{DOCS_URL}#docs",
            "headline": DOCS_TITLE,
            "description": DOCS_DESCRIPTION,
            "url": DOCS_URL,
            "image": SOCIAL_IMAGE,
            "inLanguage": "en",
            "isAccessibleForFree": True,
            "author": _AUTHOR,
            "about": {"@id": f"{DOCS_URL}#api"},
            "isPartOf": {"@id": _WEBSITE["@id"]},
        },
        _breadcrumbs((SITE_NAME, f"{CANONICAL}/"), ("API", DOCS_URL)),
    ]
    return (
        _head(title=DOCS_TITLE, description=DOCS_DESCRIPTION, url=DOCS_URL, css=DOCS_CSS, graph=graph)
        + f'<body>{_top("Docs")}<div class="wrap"><nav class="side" aria-label="On this page"><ul>{nav}</ul></nav>'
        f'<main id="main"><h1>{SITE_NAME} API</h1>'
        '<p class="lede">Stations, fares, routes, train times, maps and notices for Delhi Metro, Noida Metro, '
        "Namo Bharat and Meerut Metro, as JSON. Free, with no API key.</p>"
        "<p class=\"note\">Metro data in Delhi is a patchwork. DMRC's website has an undocumented API, NMRC only has web pages, "
        "and NCRTC runs a separate service with its own station codes. This API reads all three and returns the same shapes, "
        "so your code needs one path instead of three.</p>"
        '<div class="row"><a class="btn go" href="/playground">Open the playground</a>'
        f'<a class="btn" href="{CANONICAL}/">See the app built on it</a></div>'
        + _trip_figure()
        + f'<div class="find" role="search"><label for="find">Filter {len(ALL_ENDPOINTS)} endpoints</label>'
        '<input id="find" type="search" placeholder="For example, fare or parking" autocomplete="off" aria-keyshortcuts="/">'
        '<output id="found" for="find"></output></div><div class="line">'
        + "".join(_stop(*stop) for stop in stops)
        + f"</div></main></div>{_FOOT}<script>{DOCS_JS}</script><script>{_POSTHOG_JS}</script></body></html>"
    )


def _playground_row(endpoint: Endpoint) -> str:
    fields = "".join(
        f'<label>{p.name}<small>{escape(p.text.replace("`", ""))}</small>'
        f'<input name="{p.name}" value="{escape(p.sample or "")}" autocomplete="off" spellcheck="false"{" required" if p.required else ""}></label>'
        for p in endpoint.path_params + endpoint.query_params
    )
    text = f"<p>{_rich(endpoint.text)}</p>" if endpoint.text else ""
    return (
        f'<details class="ep" id="{endpoint.anchor}"{" data-core" if endpoint.path in CORE_PATHS else ""}>'
        + _summary(endpoint, '<span class="st" role="status"></span>')
        + f'<div class="b">{text}<form action="{escape(endpoint.path)}" data-path="{escape(endpoint.path)}"'
        f'{" data-file=1" if endpoint.opens_file else ""}>'
        + (f'<div class="f">{fields}</div>' if fields else "")
        + f'<button class="btn">{"Open file" if endpoint.opens_file else "Run"}</button></form><div class="out"></div></div></details>'
    )


@lru_cache(maxsize=1)
def _playground_html() -> str:
    sections = (
        ("Trip planner", PLANNER),
        ("Delhi Metro", DMRC),
        ("Noida Metro", NMRC),
        ("Namo Bharat and Meerut Metro", NCRTC),
        ("Offline bundle and health", EXPORT + HEALTH),
    )
    rows = "".join(
        f"<section><h2>{title}</h2>" + "".join(_playground_row(e) for g in groups for e in g.endpoints) + "</section>"
        for title, groups in sections
    )
    start, end, *_ = PLANNER[0].endpoints[0].query_params
    graph = [
        _WEBSITE,
        {
            "@type": "WebPage",
            "@id": PLAYGROUND_URL,
            "name": PLAYGROUND_TITLE,
            "description": PLAYGROUND_DESCRIPTION,
            "url": PLAYGROUND_URL,
            "inLanguage": "en",
            "about": {"@id": f"{DOCS_URL}#api"},
            "isPartOf": {"@id": _WEBSITE["@id"]},
        },
        _breadcrumbs((SITE_NAME, f"{CANONICAL}/"), ("API", DOCS_URL), ("Playground", PLAYGROUND_URL)),
    ]
    return (
        _head(title=PLAYGROUND_TITLE, description=PLAYGROUND_DESCRIPTION, url=PLAYGROUND_URL, css=PLAYGROUND_CSS, graph=graph)
        + f'<body>{_top("Playground")}<main id="main"><h1>API playground</h1>'
        f"<p>Run any of the {len(ALL_ENDPOINTS)} endpoints against the live API. Requests go straight from your browser "
        "and need no key.</p>"
        f'<form id="trip" class="trip"><label>From<input name="from_station_code" value="{start.sample}" required autocomplete="off" spellcheck="false"></label>'
        f'<label>To<input name="to_station_code" value="{end.sample}" required autocomplete="off" spellcheck="false"></label>'
        f'<button class="btn go">Run {len(CORE_PATHS)} main endpoints</button></form>'
        '<div class="recent" id="recent"></div>'
        "<p>These two station codes fill every trip endpoint below. To find a code, run "
        '<a href="#v1-dmrc-stations-search">station search</a>.</p>'
        + rows
        + f"</main>{_FOOT}<script>{PLAYGROUND_JS}</script></body></html>"
    )


@router.api_route(
    "/ph/{path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    include_in_schema=False,
)
async def posthog_proxy(path: str, request: Request) -> Response:
    """Pass the docs page's analytics to PostHog, and nothing about the visitor's session."""

    # Accept-Encoding is left to httpx, which asks for what it can decode.
    headers = {name: request.headers[name] for name in POSTHOG_REQUEST_HEADERS if name in request.headers}
    async with httpx.AsyncClient(timeout=10.0, follow_redirects=False) as client:
        upstream = await client.request(
            request.method,
            f"{POSTHOG_PROXY_HOST}/{path}",
            params=request.query_params,
            content=await request.body(),
            headers=headers,
        )
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers={name: upstream.headers[name] for name in POSTHOG_RESPONSE_HEADERS if name in upstream.headers},
    )


@router.api_route("/", methods=["GET", "HEAD"], response_class=HTMLResponse, include_in_schema=False)
async def docs() -> HTMLResponse:
    return HTMLResponse(_docs_html(), headers=PAGE_HEADERS)


@router.api_route("/playground", methods=["GET", "HEAD"], response_class=HTMLResponse, include_in_schema=False)
async def playground() -> HTMLResponse:
    return HTMLResponse(_playground_html(), headers=PAGE_HEADERS)

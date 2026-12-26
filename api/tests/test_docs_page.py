"""The docs page has to describe the API that is running, and stay findable."""

import base64
import gzip
import json
import re
import shutil
import subprocess
from html import unescape
from html.parser import HTMLParser
from pathlib import Path

import httpx
import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from pydantic import TypeAdapter

from core.canonical import CANONICAL
from main import app
from routes._docs_catalog import ALL_ENDPOINTS, EXAMPLES
from routes.docs import CORE_PATHS
from schemas.common import ApiErrorResponse

client = TestClient(app)
SPEC = app.openapi()
MODELS = {route.path: route.response_model for route in app.routes if isinstance(route, APIRoute)}
HERE = Path(__file__).parent
needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
PAGES = {"/": f"{CANONICAL}/api", "/playground": f"{CANONICAL}/api/playground"}


VOID = {"br", "circle", "img", "input", "link", "meta", "path", "polyline", "rect", "wbr"}


class Page(HTMLParser):
    """Collects the parts of the page the tests below ask about."""

    def __init__(self, html: str) -> None:
        super().__init__()
        self.meta: dict[str, str] = {}
        self.canonical: list[str] = []
        self.ids: list[str] = []
        self.links: list[str] = []
        self.headings: list[int] = []
        self.landmarks: set[str] = set()
        self.remote: list[str] = []
        self.open: list[str] = []
        self.stray: list[str] = []
        self.scripts: list[str] = []
        self.tree: list = ["#document", {}, []]
        self.nodes: list[list] = [self.tree]
        self.feed(html)

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if self.open and self.open[-1] == tag:
            self.open.pop()
            node = self.nodes.pop()
            if tag == "script" and "type" not in node[1]:
                self.scripts.append("".join(node[2]))
        else:
            self.stray.append(tag)

    def handle_data(self, data):
        self.nodes[-1][2].append(data)

    def handle_starttag(self, tag, attrs):
        node = [tag, {name: value or "" for name, value in attrs}, []]
        self.nodes[-1][2].append(node)
        if tag not in VOID:
            self.open.append(tag)
            self.nodes.append(node)
        attr = dict(attrs)
        if tag == "meta" and "content" in attr:
            self.meta[attr.get("name") or attr.get("property") or ""] = attr["content"]
        if tag == "link" and attr.get("rel") == "canonical":
            self.canonical.append(attr["href"])
        if tag in {"script", "link", "img"} and (attr.get("src") or attr.get("href", "")).startswith("http"):
            if attr.get("rel") != "canonical":
                self.remote.append(attr.get("src") or attr["href"])
        if "id" in attr:
            self.ids.append(attr["id"])
        if tag == "a":
            self.links.append(attr["href"])
        if re.fullmatch(r"h[1-6]", tag):
            self.headings.append(int(tag[1]))
        if tag in {"header", "nav", "main", "footer"}:
            self.landmarks.add(tag)


def fetch(path: str) -> tuple[str, Page]:
    html = client.get(path).text
    return html, Page(html)


def test_the_catalogue_lists_exactly_the_endpoints_the_api_serves():
    served = {path for path, methods in SPEC["paths"].items() for _ in methods}
    assert {endpoint.path for endpoint in ALL_ENDPOINTS} == served
    assert len(ALL_ENDPOINTS) == len(served)
    # The page tells readers every endpoint is a GET.
    assert {method for methods in SPEC["paths"].values() for method in methods} == {"get"}


@pytest.mark.parametrize("endpoint", ALL_ENDPOINTS, ids=lambda e: e.anchor)
def test_documented_parameters_match_the_api(endpoint):
    real = {
        (p["in"], p["name"], p.get("required", False))
        for p in SPEC["paths"][endpoint.path]["get"].get("parameters", [])
        if p["in"] != "header"
    }
    documented = {("path", p.name, p.required) for p in endpoint.path_params}
    documented |= {("query", p.name, p.required) for p in endpoint.query_params}
    assert documented == real


def assert_same_as_model(model, example):
    """Every field at every depth: none missing, none the model would drop."""

    adapter = TypeAdapter(model)
    assert adapter.dump_python(adapter.validate_python(example), mode="json", by_alias=True) == example


@pytest.mark.parametrize("endpoint", [e for e in ALL_ENDPOINTS if e.example], ids=lambda e: e.anchor)
def test_examples_are_what_the_response_model_returns(endpoint):
    assert_same_as_model(MODELS[endpoint.path], EXAMPLES[endpoint.example])


def test_the_error_example_fits_the_error_model():
    assert_same_as_model(ApiErrorResponse, EXAMPLES["error_404"])


def test_map_downloads_are_described_for_both_hosts():
    downloads = [e for e in ALL_ENDPOINTS if e.path.endswith("/download")]
    assert len(downloads) == 3
    for endpoint in downloads:
        assert "dmrc-rest-api.vercel.app" in endpoint.text and "307" in endpoint.text
        assert "ncr-metro.tashif.codes" in endpoint.text and "200" in endpoint.text
        # A browser never sees that 307: vercel.app sends page loads to the public site.
        assert "browser" in endpoint.text
        opened = client.get(
            endpoint.sample_url,
            headers={"host": "dmrc-rest-api.vercel.app", "sec-fetch-mode": "navigate"},
            follow_redirects=False,
        )
        assert opened.status_code == 308
        assert opened.headers["location"] == CANONICAL + endpoint.sample_url
    # The text is only true while the Worker follows redirects itself.
    worker = (HERE.parents[1] / "app" / "worker" / "index.ts").read_text(encoding="utf-8")
    assert "redirect: 'follow'" in worker


@pytest.mark.parametrize("path", PAGES)
def test_each_page_names_one_canonical_url_on_every_host(path):
    for host in ("testserver", "dmrc-rest-api.vercel.app"):
        page = Page(client.get(path, headers={"host": host}).text)
        assert page.canonical == [PAGES[path]]
        assert page.meta["og:url"] == PAGES[path]


def test_titles_and_descriptions_are_unique_and_fit_a_search_result():
    titles, descriptions = set(), set()
    for path in PAGES:
        html, page = fetch(path)
        title = unescape(re.search(r"<title>(.*?)</title>", html).group(1))
        assert 20 <= len(title) <= 60
        assert 70 <= len(page.meta["description"]) <= 160
        titles.add(title)
        descriptions.add(page.meta["description"])
    assert len(titles) == len(descriptions) == len(PAGES)


@pytest.mark.parametrize("path", PAGES)
def test_share_tags_and_structured_data(path):
    html, page = fetch(path)
    for name in ("og:title", "og:description", "og:image", "og:image:alt", "og:site_name"):
        assert page.meta[name]
    assert page.meta["twitter:card"] == "summary_large_image"
    assert page.meta["og:image"].startswith(f"{CANONICAL}/")

    (block,) = re.findall(r'<script type="application/ld\+json">(.*?)</script>', html, re.S)
    data = json.loads(block)
    assert data["@context"] == "https://schema.org"
    assert "BreadcrumbList" in {node["@type"] for node in data["@graph"]}
    assert "aggregateRating" not in block and "review" not in block.lower()


@pytest.mark.parametrize("path", PAGES)
def test_page_structure(path):
    _, page = fetch(path)
    assert page.open == [] and page.stray == []
    assert page.landmarks == {"header", "nav", "main", "footer"}
    assert page.headings.count(1) == 1 and page.headings[0] == 1
    assert all(b - a <= 1 for a, b in zip(page.headings, page.headings[1:]))
    assert len(page.ids) == len(set(page.ids))
    assert {link[1:] for link in page.links if link.startswith("#")} <= set(page.ids)
    # Nothing outside the document may hold up the first paint.
    assert page.remote == []


@needs_node
@pytest.mark.parametrize("path", PAGES)
def test_the_scripts_parse(path):
    # One syntax error takes the whole page down, as an invalid regex once did.
    _, page = fetch(path)
    assert page.scripts
    for script in page.scripts:
        checked = subprocess.run(["node", "--check", "-"], input=script, capture_output=True, text=True)
        assert checked.returncode == 0, checked.stderr


def run_in_page(path: str, scenario: str):
    """Run JavaScript in the page, after the page's own scripts. See `fixtures/page_dom.cjs`."""

    _, page = fetch(path)
    done = subprocess.run(
        ["node", str(HERE / "fixtures" / "page_dom.cjs")],
        input=json.dumps({"tree": page.tree, "scripts": page.scripts, "scenario": scenario}),
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


@needs_node
def test_a_link_to_a_section_the_filter_hides_clears_the_filter():
    assert run_in_page(
        "/",
        """
        const input = document.getElementById('find'), noida = document.getElementById('nmrc');
        const link = (id) => document.querySelector(`.side a[href="#${id}"]`);
        const type = (text) => { input.value = text; input.fire('input'); };
        const seen = [];
        type('parking');
        seen.push([input.value, noida.hidden]);
        link('ncrtc').click();  // has the match, so the filter stays
        seen.push([input.value, noida.hidden]);
        link('nmrc').click();
        seen.push([input.value, noida.hidden]);
        type('parking');
        link('nmrc').click();  // already in the address bar, so no hashchange
        seen.push([input.value, noida.hidden]);
        return seen;
        """,
    ) == [["parking", True], ["parking", True], ["", False], ["", False]]


@needs_node
def test_running_an_endpoint_keeps_focus_and_ignores_repeat_clicks():
    assert run_in_page(
        "/playground",
        """
        const button = document.querySelector('#v1-health form button');
        const state = () => [document.activeElement === button, button.getAttribute('aria-disabled'), requests.length];
        button.focus();
        button.click(); button.click(); button.click();
        const running = state();
        requests[0].reject(new Error('offline'));
        await settled();
        const finished = state();
        button.click();
        return [running, finished, state()];
        """,
    ) == [[True, "true", 1], [True, None, 1], [True, "true", 2]]


@needs_node
def test_running_the_main_endpoints_keeps_focus_and_ignores_repeat_clicks():
    assert run_in_page(
        "/playground",
        """
        const button = document.querySelector('#trip button'), label = button.textContent;
        button.focus();
        button.click(); button.click();
        const running = [document.activeElement === button, button.getAttribute('aria-disabled'), requests.length];
        requests.forEach((request) => request.reject(new Error('offline')));
        await settled();
        return [running, [document.activeElement === button, button.getAttribute('aria-disabled'), button.textContent === label]];
        """,
    ) == [[True, "true", len(CORE_PATHS)], [True, None, True]]


def test_the_playground_can_run_its_main_endpoints():
    endpoints = {e.path: e for e in ALL_ENDPOINTS}
    assert all(endpoints[path].sample_url for path in CORE_PATHS)


@pytest.mark.parametrize("path", PAGES)
def test_pages_are_cacheable_and_answer_head(path):
    response = client.get(path)
    assert "max-age=300" in response.headers["cache-control"]
    assert "stale-while-revalidate" in response.headers["cdn-cache-control"]
    # On vercel.app the same address redirects browsers. Vercel does not say it
    # keeps the two apart, so it stores neither.
    assert response.headers["vercel-cdn-cache-control"] == "no-store"
    assert "x-robots-tag" not in response.headers
    assert client.head(path).status_code == 200


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json", "/api/v1/health"])
def test_everything_else_stays_out_of_search(path):
    assert client.get(path).headers["x-robots-tag"] == "noindex"


SCRIPT = b"!function(){}();" * 200
SCRIPT_AS_BROTLI = base64.b64decode("G38M+CVDdvoSAWQeqwGUqcSrEAAE")


@pytest.fixture
def posthog(monkeypatch):
    """Stands in for PostHog. Set `answer`, then read the requests that reached it."""

    class PostHog:
        requests: list[httpx.Request] = []
        answer = staticmethod(lambda request: httpx.Response(200, content=SCRIPT))

    stub = PostHog()
    stub.requests = []

    def handle(request: httpx.Request) -> httpx.Response:
        stub.requests.append(request)
        return stub.answer(request)

    real = httpx.AsyncClient
    monkeypatch.setattr("routes.docs.httpx.AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handle), **kw))
    return stub


def test_the_analytics_script_arrives_readable(posthog):
    """The page once loaded compressed bytes as JavaScript, because nobody had undone the Brotli."""

    def answer(request: httpx.Request) -> httpx.Response:
        # The best encoding on offer, as PostHog picks it. httpx offers Brotli
        # itself where the brotli package is installed, and can then undo it.
        accepted = request.headers["accept-encoding"]
        encoding, body = ("br", SCRIPT_AS_BROTLI) if "br" in accepted else ("gzip", gzip.compress(SCRIPT))
        return httpx.Response(200, content=body, headers={"content-encoding": encoding, "content-length": str(len(body))})

    posthog.answer = answer
    response = client.get("/ph/static/array.js", headers={"accept-encoding": "gzip, deflate, br, zstd"})
    assert response.content == SCRIPT
    assert int(response.headers["content-length"]) == len(SCRIPT)


def test_the_analytics_proxy_passes_on_nothing_personal(posthog):
    posthog.answer = lambda request: httpx.Response(
        200,
        json={"status": 1},
        headers={
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "set-cookie": "ph=1; Domain=tashif.codes",
            "access-control-allow-origin": "*",
            "etag": '"1"',
            "server": "envoy",
        },
    )
    response = client.post(
        "/ph/e/?compression=gzip-js",
        content=b"event",
        headers={
            "content-type": "text/plain",
            "user-agent": "Mozilla/5.0",
            "cookie": "session=secret",
            "authorization": "Bearer secret",
            "referer": "https://ncr-metro.tashif.codes/api?from=home",
            "origin": "https://ncr-metro.tashif.codes",
            "x-forwarded-for": "203.0.113.7",
            "if-none-match": '"1"',
        },
    )
    (sent,) = posthog.requests
    assert str(sent.url) == "https://eu.i.posthog.com/e/?compression=gzip-js"
    assert sent.content == b"event"
    # The first three are ours to pass on. httpx writes the rest itself.
    assert set(sent.headers) == {"accept", "content-type", "user-agent"} | {"host", "accept-encoding", "connection", "content-length"}
    assert sent.headers["content-type"] == "text/plain"

    assert response.json() == {"status": 1}
    ours = {"content-length", "x-robots-tag"}
    assert set(response.headers) == {"content-type", "cache-control", "x-content-type-options"} | ours


def test_the_analytics_proxy_does_not_follow_redirects(posthog):
    posthog.answer = lambda request: httpx.Response(302, headers={"location": "https://elsewhere.example/"})
    response = client.get("/ph/static/array.js", follow_redirects=False)
    assert len(posthog.requests) == 1
    assert response.status_code == 302
    assert "location" not in response.headers

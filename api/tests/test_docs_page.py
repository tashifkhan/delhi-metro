"""The docs page has to describe the API that is running, and stay findable."""

import json
import re
from html import unescape
from html.parser import HTMLParser

import pytest
from fastapi.testclient import TestClient
from pydantic import TypeAdapter

from core.canonical import CANONICAL
from main import app
from routes._docs_catalog import ALL_ENDPOINTS, EXAMPLES
from routes.docs import CORE_PATHS

client = TestClient(app)
SPEC = app.openapi()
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
        self.feed(html)

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if self.open and self.open[-1] == tag:
            self.open.pop()
        else:
            self.stray.append(tag)

    def handle_starttag(self, tag, attrs):
        if tag not in VOID:
            self.open.append(tag)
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


@pytest.mark.parametrize("endpoint", [e for e in ALL_ENDPOINTS if e.example], ids=lambda e: e.anchor)
def test_examples_fit_the_response_model(endpoint):
    schema = SPEC["paths"][endpoint.path]["get"]["responses"]["200"]["content"]["application/json"]["schema"]
    example = EXAMPLES[endpoint.example]
    if schema.get("type") == "array":
        assert isinstance(example, list) and example
        name, items = schema["items"]["$ref"].rsplit("/", 1)[-1], example
    elif "$ref" in schema:
        name, items = schema["$ref"].rsplit("/", 1)[-1], [example]
    else:
        return
    known = SPEC["components"]["schemas"][name]
    for item in items:
        assert set(known.get("required", [])) <= set(item)
        # Some models pass on operator fields they do not declare.
        if not known.get("additionalProperties"):
            assert set(item) <= set(known["properties"])


def test_examples_are_plain_json():
    TypeAdapter(dict).validate_python(EXAMPLES)
    assert {e.example for e in ALL_ENDPOINTS if e.example} <= set(EXAMPLES)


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


def test_the_scripts_have_no_reversed_character_range():
    # A `[→->]` range once threw while parsing and took the whole playground down.
    assert "[\u2192->]" not in client.get("/playground").text


def test_the_playground_can_run_its_main_endpoints():
    endpoints = {e.path: e for e in ALL_ENDPOINTS}
    assert all(endpoints[path].sample_url for path in CORE_PATHS)


@pytest.mark.parametrize("path", PAGES)
def test_pages_are_cacheable_and_answer_head(path):
    response = client.get(path)
    assert "max-age=300" in response.headers["cache-control"]
    assert "stale-while-revalidate" in response.headers["cdn-cache-control"]
    assert "x-robots-tag" not in response.headers
    assert client.head(path).status_code == 200


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json", "/api/v1/health"])
def test_everything_else_stays_out_of_search(path):
    assert client.get(path).headers["x-robots-tag"] == "noindex"

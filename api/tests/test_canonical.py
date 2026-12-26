from fastapi import FastAPI, Response
from fastapi.testclient import TestClient

from core.canonical import CanonicalHostMiddleware


def make_client() -> TestClient:
    app = FastAPI()
    app.add_middleware(CanonicalHostMiddleware)

    @app.get("/")
    def root():
        return {"ok": True}

    @app.get("/api/v1/dmrc/lines")
    def lines():
        return []

    @app.get("/varies")
    def varies(response: Response):
        response.headers["Vary"] = "Accept"
        return {}

    return TestClient(app)


NAVIGATE = {"host": "dmrc-rest-api.vercel.app", "sec-fetch-mode": "navigate"}


def test_browser_visit_to_vercel_host_goes_to_the_canonical_docs():
    response = make_client().get("/", headers=NAVIGATE, follow_redirects=False)
    assert response.status_code == 308
    assert response.headers["location"] == "https://ncr-metro.tashif.codes/api"


def test_browser_visit_keeps_api_paths_and_query():
    response = make_client().get("/api/v1/dmrc/lines?x=1", headers=NAVIGATE, follow_redirects=False)
    assert response.headers["location"] == "https://ncr-metro.tashif.codes/api/v1/dmrc/lines?x=1"


def test_app_and_worker_requests_are_not_redirected():
    client = make_client()
    # The native app and the Cloudflare Worker send no Sec-Fetch-Mode.
    response = client.get("/api/v1/dmrc/lines", headers={"host": "dmrc-rest-api.vercel.app"})
    assert response.status_code == 200
    # Other hosts, e.g. local dev, are left alone even for page loads.
    response = client.get("/", headers={"host": "localhost", "sec-fetch-mode": "navigate"})
    assert response.status_code == 200


def test_a_cache_cannot_swap_the_page_and_the_redirect():
    # The same vercel.app address answers a browser with a redirect and the app
    # with content, so whatever stores one must not hand it out for the other.
    client = make_client()
    for path in ("/", "/api/v1/dmrc/lines"):
        redirect = client.get(path, headers=NAVIGATE, follow_redirects=False)
        content = client.get(path, headers={"host": "dmrc-rest-api.vercel.app"})
        assert redirect.headers["vary"] == content.headers["vary"] == "Sec-Fetch-Mode"
        # A 308 is kept for good unless told otherwise.
        assert redirect.headers["cache-control"] == "no-store"


def test_vary_is_added_to_what_a_route_already_sends():
    client = make_client()
    assert client.get("/varies", headers={"host": "dmrc-rest-api.vercel.app"}).headers["vary"] == "Accept, Sec-Fetch-Mode"
    # Hosts that never redirect have nothing to keep apart.
    assert client.get("/varies").headers["vary"] == "Accept"

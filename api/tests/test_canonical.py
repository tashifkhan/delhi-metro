from fastapi import FastAPI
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

"""A stale fare, live status, parking count or alert is worse than an error.

These tests poll the API through a fake CDN and measure how old the data really
is, with the operators working and then down.
"""

from __future__ import annotations

import unittest
from collections.abc import Callable
from datetime import datetime

from schemas.planner import PlannedJourney
from tests.data_age import DELHI, Clock, FakeCdn, Operators

V1 = "/api/v1"
PLAN = "/api/v2/journeys/plan?from_station_code={}&to_station_code={}"

# Path, age limit in seconds, and where the read times are in the response.
LIVE: dict[str, tuple[str, int, Callable[[dict], list[float]]]] = {
    "DMRC line status": (
        f"{V1}/dmrc/lines", 120, lambda body: [body[0]["status"]]
    ),
    "DMRC stations on a line": (
        f"{V1}/dmrc/lines/LN1/stations", 120, lambda body: [body[0]["status"]]
    ),
    "DMRC lift status": (
        f"{V1}/dmrc/stations/RI", 120, lambda body: [body["lifts"][0]["status"]]
    ),
    "DMRC v1 fare": (
        f"{V1}/dmrc/journeys/fare-route?from_station_code=AIIMS&to_station_code=GNPK",
        120,
        lambda body: [body["weekday_fare"]],
    ),
    "DMRC notices": (
        f"{V1}/dmrc/notifications", 300, lambda body: [body[0]["title"]]
    ),
    "NMRC notices": (
        f"{V1}/nmrc/notifications", 300, lambda body: [row["title"] for row in body]
    ),
    "NCRTC notices": (
        f"{V1}/ncrtc/notifications", 300, lambda body: [body[0]["title"]]
    ),
    "NCRTC live trains": (
        f"{V1}/ncrtc/trains/live", 60, lambda body: [body["data"]["read_at"]]
    ),
    "NCRTC next trains": (
        f"{V1}/ncrtc/stations/Z00/next-trains",
        60,
        lambda body: [body["data"]["read_at"]],
    ),
    "NCRTC parking": (
        f"{V1}/ncrtc/parking", 60, lambda body: [body["data"]["live"][0]["read_at"]]
    ),
    "NCRTC lift status": (
        f"{V1}/ncrtc/stations/Z00", 120, lambda body: [body["lifts"][0]["location"]]
    ),
    "NCRTC parking on a station page": (
        f"{V1}/ncrtc/stations/Z00",
        60,
        lambda body: [space["read_at"] for space in body["parkings"]],
    ),
    "Delhi plan": (
        PLAN.format("AIIMS", "ASDM"), 60, lambda body: [body["fare"]["normal"]]
    ),
    "Noida plan": (
        PLAN.format("NM04", "NM17"), 300, lambda body: [body["fare"]["normal"]]
    ),
    "Namo Bharat plan": (
        PLAN.format("Z00", "A12"), 300, lambda body: [body["fare"]["normal"]]
    ),
    "Delhi to Noida plan": (
        PLAN.format("AIIMS", "NM17"),
        300,
        lambda body: [fare["normal"] for fare in body["fare"]["breakdown"]],
    ),
}
EVERY_OPERATOR = {
    "dmrc", "sarthi", "nmrc", "stations/v2/details", "parking/v1/live",
    "parking/v1/charges", "trains/v3/live", "trains/v2/frequency",
    "web/notifications", "app-banners", "statics/news", "tickets/journey/fare/v3",
}  # fmt: skip


class AgeLimitTests(unittest.TestCase):
    def poll(self, name: str, warm_up: str | None = None) -> None:
        """Ask every 7 s for 14 minutes. The operators stop after 7."""

        path, limit, read_times = LIVE[name]
        clock = Clock(self)
        operators = Operators(self, clock)
        cdn = FakeCdn(clock)
        if warm_up:
            # Something else fills the process caches 59 s earlier.
            self.assertEqual(cdn.client.get(warm_up).status_code, 200)
            clock.now += 59

        oldest = served = 0.0
        while clock.now < clock.start + 840:
            if clock.now >= clock.start + 420:
                operators.down = EVERY_OPERATOR
            response = cdn.get(path)
            if response.status_code == 200:
                body = response.json()
                if not (isinstance(body, dict) and body.get("fallback_reason")):
                    times = [float(value) for value in read_times(body)]
                    served += bool(times)
                    oldest = max([oldest, *(clock.now - at for at in times)])
            else:
                self.assertEqual(response.status_code, 502, response.text)
                self.assertGreaterEqual(clock.now, clock.start + 420, response.text)
            clock.now += 7

        self.assertGreater(served, 50)
        self.assertLessEqual(oldest, limit)

    def test_combined_plan_keeps_no_leg_past_the_plan_limit(self) -> None:
        clock = Clock(self)
        operators = Operators(self, clock)
        cdn = FakeCdn(clock)
        path = PLAN.format("AIIMS", "NM17")
        for _ in range(40):
            fares = cdn.get(path).json()["fare"]["breakdown"]
            self.assertLessEqual(clock.now - fares[0]["normal"], 60)
            clock.now += 7
        # 280 s at a minute each, not one request per poll.
        asked = [item for item in operators.asked if item.startswith("sarthi:")]
        self.assertLessEqual(len(asked), 6)

    def test_parking_read_for_another_page_keeps_its_age(self) -> None:
        self.poll("NCRTC parking on a station page", warm_up=f"{V1}/ncrtc/parking")

    def test_line_status_read_for_the_station_list_keeps_its_age(self) -> None:
        self.poll("DMRC line status", warm_up=f"{V1}/dmrc/stations/search")


def _age_test(name: str) -> Callable[[AgeLimitTests], None]:
    def test(self: AgeLimitTests) -> None:
        self.poll(name)

    return test


for _name in LIVE:
    _slug = _name.lower().replace(" ", "_")
    setattr(AgeLimitTests, f"test_age_of_{_slug}", _age_test(_name))


class OutageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.clock = Clock(self)
        self.operators = Operators(self, self.clock)
        self.cdn = FakeCdn(self.clock)

    def test_live_reads_fail_fast_during_an_outage(self) -> None:
        self.operators.down = EVERY_OPERATOR
        path = f"{V1}/dmrc/lines"
        for _ in range(5):
            self.assertEqual(self.cdn.get(path).status_code, 502)
            self.clock.now += 5
        self.assertEqual(self.operators.asked, ["dmrc:line_list"])
        self.operators.down = set()
        self.clock.now += 10
        self.assertEqual(self.cdn.get(path).status_code, 200)

    def test_station_names_survive_a_dmrc_outage(self) -> None:
        path = f"{V1}/dmrc/stations/search"
        self.cdn.client.get(path)
        self.operators.down = {"dmrc"}
        self.clock.now += 3600
        response = self.cdn.client.get(path)
        self.assertEqual(response.json()[0]["station_name"], "Rithala")
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_a_missing_ncrtc_feed_is_not_cached_as_an_empty_list(self) -> None:
        self.operators.down = {"web/notifications"}
        response = self.cdn.get(f"{V1}/ncrtc/notifications")
        self.assertEqual((response.status_code, response.json()), (200, []))
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.operators.down = set()
        self.clock.now += 31
        self.assertEqual(len(self.cdn.get(f"{V1}/ncrtc/notifications").json()), 1)

    def test_an_expired_empty_ncrtc_feed_is_not_cached(self) -> None:
        path = f"{V1}/ncrtc/notifications"
        self.cdn.client.get(path)
        self.operators.down = {"app-banners"}  # It was, and stays, empty.
        self.clock.now += 86_400
        response = self.cdn.client.get(path)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_half_an_nmrc_notice_list_is_not_cached(self) -> None:
        path = f"{V1}/nmrc/notifications"
        self.operators.down = {"/Media/Press-Release"}
        for _ in range(3):
            response = self.cdn.get(path)
            self.assertEqual(len(response.json()), 1)
            self.assertEqual(response.headers["cache-control"], "no-store")
        # The page that is down is left alone, and the other one is reused.
        self.assertEqual(len(self.operators.asked), 2)
        self.operators.down = set()
        self.clock.now += 31
        self.assertEqual(len(self.cdn.get(path).json()), 2)

    def test_station_page_without_parking_is_not_cached(self) -> None:
        self.operators.down = {"parking/v1/live"}
        response = self.cdn.get(f"{V1}/ncrtc/stations/Z00")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["has_parking"])
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_combined_plan_with_a_fallback_leg_is_retried(self) -> None:
        path = PLAN.format("AIIMS", "NM17")
        self.operators.down = {"sarthi"}
        response = self.cdn.get(path)
        plan = PlannedJourney.model_validate(response.json())
        self.assertIn("sarthi is down", plan.fallback_reason)
        self.assertEqual(response.headers["cache-control"], "no-store")

        self.operators.down = set()
        self.clock.now += 1
        response = self.cdn.get(path)
        self.assertIsNone(response.json()["fallback_reason"])
        self.assertEqual(response.headers["cache-control"], "public, max-age=0, s-maxage=60")

    def test_dmrc_plan_without_train_times_is_not_cached(self) -> None:
        path = PLAN.format("AIIMS", "ASDM") + "&source=dmrc"
        self.assertIn("s-maxage", self.cdn.client.get(path).headers["cache-control"])
        self.operators.down = {
            "first_and_last_train_with_filter/AIIMS/ASDM/least-distance/"
        }
        response = self.cdn.client.get(path)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_noida_fallback_fare_is_not_cached(self) -> None:
        self.operators.down = {"nmrc"}
        response = self.cdn.get(PLAN.format("NM04", "NM17"))
        self.assertIn("published fare table", response.json()["fallback_reason"])
        self.assertEqual(response.headers["cache-control"], "no-store")


class FarePeriodTests(unittest.TestCase):
    def check(self, before: datetime, path: str, price: Callable[[dict], object]) -> None:
        """The cached answer must match a new one on both sides of the change."""

        clock = Clock(self, wall=before)
        Operators(self, clock)
        cdn = FakeCdn(clock)
        seen = set()
        for _ in range(12):
            body = cdn.get(path).json()
            fresh = cdn.client.get(path).json()
            self.assertEqual(price(body), price(fresh), clock.wall)
            seen.add(price(body))
            clock.now += 10
        self.assertEqual(len(seen), 2, "the fare never changed")

    def test_plan_for_now_changes_price_when_the_period_does(self) -> None:
        for name, path in {
            "within Delhi": PLAN.format("AIIMS", "ASDM"),
            "Delhi to Noida": PLAN.format("AIIMS", "NM17"),
        }.items():
            for hour in (8, 12, 17, 21):
                with self.subTest(name, hour=hour):
                    self.check(
                        datetime(2026, 12, 23, hour - 1, 59, 31, tzinfo=DELHI),
                        path,
                        lambda body: body["fare"]["smart_card"]["off_peak"],
                    )

    def test_noida_fare_changes_when_sunday_starts(self) -> None:
        self.check(
            datetime(2026, 12, 26, 23, 59, 31, tzinfo=DELHI),
            PLAN.format("NM04", "NM17"),
            lambda body: body["fare"]["applicable"] == body["fare"]["special"],
        )


if __name__ == "__main__":
    unittest.main()

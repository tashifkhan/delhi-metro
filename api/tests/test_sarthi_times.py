"""Leg times: Sarthi starts every leg at its own current time."""

from __future__ import annotations

import json
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import AsyncMock, patch

from services.dmrc import sarthi

RECORDED = json.loads((Path(__file__).parent / "fixtures" / "sarthi-aiims-asdm.json").read_text())


class LegTimeTests(unittest.IsolatedAsyncioTestCase):
    async def times(self, journey_time: datetime | None = None, **first_leg) -> list[tuple]:
        payload = json.loads(json.dumps(RECORDED))
        key = "route" if "route" in payload else "routes"
        payload[key][0].update(first_leg)
        with patch.object(sarthi.sarthi_client, "get_json_dict", AsyncMock(return_value=payload)):
            plan = await sarthi.plan_journey(
                from_station_code="AIIMS", to_station_code="ASDM", journey_time=journey_time
            )
        return [(leg.start_time, leg.end_time) for leg in plan.legs]

    async def test_the_last_leg_ends_when_the_trip_does(self) -> None:
        # 13:30 on the Yellow Line, 5 minutes to change, 12:14 on the Blue Line:
        # the 31 minutes Sarthi gives as the total.
        self.assertEqual(
            await self.times(), [("11:27:49", "11:41:19"), ("11:46:19", "11:58:33")]
        )

    async def test_a_chosen_departure_is_where_the_trip_starts(self) -> None:
        self.assertEqual(
            await self.times(datetime(2026, 12, 27, 23, 40)),
            [("23:40:00", "23:53:30"), ("23:58:30", "00:10:44")],
        )

    async def test_times_that_cannot_be_worked_out_are_left_empty(self) -> None:
        self.assertEqual(
            await self.times(path_time=None), [("11:27:49", None), (None, None)]
        )


if __name__ == "__main__":
    unittest.main()

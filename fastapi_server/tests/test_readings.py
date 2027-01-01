# Copyright 2026 DataRobot, Inc.
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

AS_OF = "2026-03-01T00:38:40Z"


def test_readings_need_a_signed_in_user(simple_client: TestClient) -> None:
    response = simple_client.get("/api/v1/readings", params={"as_of": AS_OF})
    assert response.status_code == 401


def test_readings_end_at_as_of(authenticated_client: TestClient) -> None:
    response = authenticated_client.get("/api/v1/readings", params={"as_of": AS_OF})
    assert response.status_code == 200
    body = response.json()
    assert [w["well"] for w in body["wells"]] == [f"GUY-00{n}" for n in range(1, 5)]
    for well in body["wells"]:
        # 15 minutes at 5 seconds, both ends included.
        assert len(well["readings"]) == 181
        assert well["readings"][-1]["timestamp"] == AS_OF
        assert all(entry["timestamp"] <= AS_OF for entry in well["log"])


def test_work_that_began_before_the_window_is_kept_while_it_runs(
    authenticated_client: TestClient,
) -> None:
    body = authenticated_client.get("/api/v1/readings", params={"as_of": AS_OF}).json()
    log = {w["well"]: w["log"] for w in body["wells"]}["GUY-004"]
    assert [e["event_type"] for e in log] == ["pump_rate_change"]
    started = datetime.fromisoformat(log[0]["timestamp"])
    assert started < datetime(2026, 3, 1, 0, 23, 40, tzinfo=timezone.utc)


@pytest.mark.parametrize("params", [{"as_of": "noon"}, {"as_of": AS_OF, "minutes": 0}])
def test_bad_requests_are_refused(
    authenticated_client: TestClient, params: dict[str, str]
) -> None:
    response = authenticated_client.get("/api/v1/readings", params=params)
    assert response.status_code == 422

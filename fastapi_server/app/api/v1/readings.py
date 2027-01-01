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
"""The readings behind the strip chart: every channel for every well over the last few
minutes, plus the operations log drawn on top of it.

The agent's tools return two minutes at a time, which is right for scoring and far too
short to see a kick develop. Sending the longer history through the LLM would cost tokens
and could be paraphrased, so the chart reads it here. ``drilling_data`` is a link to the
agent's own files: one copy, so the chart and the verdicts can never disagree.
"""

import csv
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

from datarobot.auth.session import AuthCtx
from datarobot.auth.typing import Metadata
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.auth.ctx import must_get_auth_ctx

readings_router = APIRouter(tags=["Readings"])

_DATA_DIR = Path(__file__).parents[2] / "drilling_data"
_TIMESTAMP_FORMAT = "%Y-%m-%dT%H:%M:%SZ"


class Reading(BaseModel):
    timestamp: datetime
    flow_in_gpm: float
    flow_out_gpm: float
    spp_psi: float
    gas_units: float
    pit_volume_bbl: float


class LogEntry(BaseModel):
    timestamp: datetime
    event_type: str
    duration_min: float
    detail: str


class WellReadings(BaseModel):
    well: str
    readings: list[Reading]
    log: list[LogEntry]


class ReadingsResponse(BaseModel):
    start: datetime
    as_of: datetime
    wells: list[WellReadings]


def _rows(name: str) -> list[dict[str, str]]:
    with (_DATA_DIR / name).open(newline="") as handle:
        return list(csv.DictReader(handle))


@lru_cache(maxsize=1)
def _load() -> dict[str, tuple[list[Reading], list[LogEntry]]]:
    wells: dict[str, tuple[list[Reading], list[LogEntry]]] = {}
    for row in _rows("drilling-telemetry.csv"):
        wells.setdefault(row["series_id"], ([], []))[0].append(
            Reading.model_validate(row)
        )
    for row in _rows("drilling-ops-log.csv"):
        wells.setdefault(row["series_id"], ([], []))[1].append(
            LogEntry.model_validate(row)
        )
    for readings, log in wells.values():
        readings.sort(key=lambda r: r.timestamp)
        log.sort(key=lambda e: e.timestamp)
    return wells


@readings_router.get("/readings")
async def get_readings(
    as_of: str = Query(
        description="Newest reading to include, as 2026-03-01T00:38:40Z"
    ),
    minutes: int = Query(default=15, ge=1, le=60),
    _: AuthCtx[Metadata] = Depends(must_get_auth_ctx),
) -> ReadingsResponse:
    """Readings and log entries for every well in the window that ends at ``as_of``.
    Nothing after ``as_of`` is returned, so the chart never shows the future.
    """
    try:
        end = datetime.strptime(as_of, _TIMESTAMP_FORMAT).replace(tzinfo=timezone.utc)
    except ValueError:
        raise HTTPException(
            status_code=422, detail="as_of must look like 2026-03-01T00:38:40Z"
        )
    start = end - timedelta(minutes=minutes)
    return ReadingsResponse(
        start=start,
        as_of=end,
        wells=[
            WellReadings(
                well=well,
                readings=[r for r in readings if start <= r.timestamp <= end],
                # An entry that began before the window still counts while it runs.
                log=[
                    e
                    for e in log
                    if e.timestamp <= end
                    and e.timestamp + timedelta(minutes=e.duration_min) >= start
                ],
            )
            for well, (readings, log) in sorted(_load().items())
        ],
    )

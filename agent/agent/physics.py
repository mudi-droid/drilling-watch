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
import statistics
from typing import Sequence, TypedDict

PIT_DEADBAND_BBL_PER_MIN: float = 1.0
SPP_DEADBAND_PSI: float = 30.0
FLOW_DEADBAND_GPM: float = 10.0
SPP_BASELINE_PSI: float = 3025.0

TelemetryRow = dict[str, str]


def _median(window: Sequence[TelemetryRow], column: str) -> float:
    return statistics.median(float(row[column]) for row in window)


def well_state(window: Sequence[TelemetryRow], probability: float) -> str:
    """Physics names the shape; the model decides if the formation is involved.

    window      25 rows, oldest first, each a dict of the telemetry columns
    probability the classifier's P(well_event=1) for the newest row
    """
    spp: float = _median(window, "spp_psi") - SPP_BASELINE_PSI
    flow: float = _median(window, "delta_flow_gpm")
    pit: float = _median(window, "pit_rate_bbl_per_min")

    spp_dir = (
        "rising"
        if spp > SPP_DEADBAND_PSI
        else "falling"
        if spp < -SPP_DEADBAND_PSI
        else "flat"
    )
    flow_dir = (
        "out_exceeds_in"
        if flow > FLOW_DEADBAND_GPM
        else "in_exceeds_out"
        if flow < -FLOW_DEADBAND_GPM
        else "flat"
    )
    pit_dir = (
        "gaining"
        if pit > PIT_DEADBAND_BBL_PER_MIN
        else "losing"
        if pit < -PIT_DEADBAND_BBL_PER_MIN
        else "steady"
    )

    if probability >= 0.5:
        if spp_dir == "falling" and flow_dir == "out_exceeds_in":
            return "kick"
        if spp_dir == "falling" and flow_dir == "in_exceeds_out":
            return "lost circulation"
        return "watch"

    if spp_dir == "rising":
        return "rate change"
    if spp_dir == "flat" and pit_dir == "gaining":
        return "mud transfer"
    return "quiet"


class OpsLogEntry(TypedDict):
    timestamp: str
    event_type: str
    detail: str
    duration_min: float
    minutes_ago: float
    still_active: bool


# Static UI metadata from the spec's `wells` block. Not a model input, never
# evidence, never scored. Present only so the map has something to plot.
WELL_POSITIONS: dict[str, tuple[float, float]] = {
    "GUY-001": (7.420, -57.120),
    "GUY-002": (7.350, -57.040),
    "GUY-003": (7.480, -56.980),
    "GUY-004": (7.290, -57.190),
}

WELL_IDS: list[str] = ["GUY-001", "GUY-002", "GUY-003", "GUY-004"]

# The row being scored plus the 24 before it. Not negotiable.
SCORING_WINDOW_ROWS: int = 25

# Earliest scorable as_of - use this literal, do not re-derive from row indices.
EARLIEST_SCORABLE_AS_OF: str = "2026-03-01T00:02:00Z"


def incident_from_delta_flow(well_event: bool, delta_flow_gpm: float) -> str | None:
    """At high probability the sign of delta flow names the incident.

    Positive delta flow (flow out exceeding flow in) is a kick; negative is a
    lost circulation. The model does not provide this - it only says whether the
    formation is involved. Null when well_event is false.
    """
    if not well_event:
        return None
    return "kick" if delta_flow_gpm > 0 else "lost_circulation"


def readings_trend(then: Sequence[TelemetryRow], now: Sequence[TelemetryRow]) -> str:
    """Whether a well moved away from normal between two windows: "worse", "better",
    "mixed" or "steady".

    Uses the flow imbalance and the standpipe pressure's distance from baseline. A
    channel counts only if its median moved by more than its deadband AND its newest
    reading moved the same way, so noise is never reported as a change.
    """
    channels = (
        ("delta_flow_gpm", 0.0, FLOW_DEADBAND_GPM),
        ("spp_psi", SPP_BASELINE_PSI, SPP_DEADBAND_PSI),
    )
    moves: set[str] = set()
    for column, normal, deadband in channels:
        median_change = abs(_median(now, column) - normal) - abs(
            _median(then, column) - normal
        )
        newest_change = abs(float(now[-1][column]) - normal) - abs(
            float(then[-1][column]) - normal
        )
        if median_change > deadband and newest_change > 0:
            moves.add("worse")
        elif median_change < -deadband and newest_change < 0:
            moves.add("better")
    if len(moves) == 2:
        return "mixed"
    return moves.pop() if moves else "steady"

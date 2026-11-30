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
"""Read-only access to the replayed hour of telemetry and the operations log.

Both files are shipped inside the package under ``data/``. Loading is stateless:
nothing about a conversation changes what these functions return, so the same
well at the same ``as_of`` yields identical numbers every time.
"""

import csv
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Mapping, Sequence, TypeVar

from agent.physics import (
    EARLIEST_SCORABLE_AS_OF,
    SCORING_WINDOW_ROWS,
    WELL_IDS,
    OpsLogEntry,
    TelemetryRow,
)

_DATA_DIR = Path(__file__).parent / "data"
_TELEMETRY_FILE = _DATA_DIR / "drilling-telemetry.csv"
_OPS_LOG_FILE = _DATA_DIR / "drilling-ops-log.csv"

TIMESTAMP_FORMAT = "%Y-%m-%dT%H:%M:%SZ"

# The three channels the model never sees but the agent and UI do, plus the four
# the model consumes - all six live in the telemetry file.
ALL_CHANNELS: list[str] = [
    "flow_in_gpm",
    "flow_out_gpm",
    "delta_flow_gpm",
    "spp_psi",
    "gas_units",
    "pit_volume_bbl",
]


class DataError(Exception):
    """Raised when a request cannot be satisfied from the data as loaded."""


def parse_timestamp(value: str) -> datetime:
    """Parse a data timestamp. The trailing Z is required by the prediction API."""
    if not value.endswith("Z"):
        raise DataError(f"timestamp missing trailing Z: {value!r}")
    return datetime.strptime(value, TIMESTAMP_FORMAT).replace(tzinfo=timezone.utc)


def format_timestamp(value: datetime) -> str:
    return value.strftime(TIMESTAMP_FORMAT)


@lru_cache(maxsize=1)
def _telemetry_by_well() -> dict[str, list[TelemetryRow]]:
    """Load telemetry once, grouped by well, oldest first."""
    grouped: dict[str, list[TelemetryRow]] = {well: [] for well in WELL_IDS}
    with _TELEMETRY_FILE.open(newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            series_id = row["series_id"]
            if series_id in grouped:
                grouped[series_id].append(row)
    for well, rows in grouped.items():
        rows.sort(key=lambda r: r["timestamp"])
    return grouped


@lru_cache(maxsize=1)
def _ops_log_by_well() -> dict[str, list[dict[str, str]]]:
    """Load the operations log once, grouped by well, oldest first."""
    grouped: dict[str, list[dict[str, str]]] = {well: [] for well in WELL_IDS}
    with _OPS_LOG_FILE.open(newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            series_id = row["series_id"]
            if series_id in grouped:
                grouped[series_id].append(row)
    for well, rows in grouped.items():
        rows.sort(key=lambda r: r["timestamp"])
    return grouped


def validate_well(well: str) -> None:
    if well not in WELL_IDS:
        raise DataError(f"unknown well {well!r}; expected one of {WELL_IDS}")


def latest_timestamp(well: str) -> str:
    validate_well(well)
    rows = _telemetry_by_well()[well]
    if not rows:
        raise DataError(f"no telemetry for {well!r}")
    return rows[-1]["timestamp"]


def telemetry_length(well: str) -> int:
    """Number of telemetry rows for a well. The playhead derives its last step
    from this so it never drifts from the CSV.
    """
    validate_well(well)
    return len(_telemetry_by_well()[well])


def row_timestamp_at(well: str, index: int) -> str:
    """Timestamp of a telemetry row by index, oldest first. Clamped to the last
    row so a step past the end still resolves to a scorable moment.
    """
    validate_well(well)
    rows = _telemetry_by_well()[well]
    if not rows:
        raise DataError(f"no telemetry for {well!r}")
    clamped = max(0, min(index, len(rows) - 1))
    return rows[clamped]["timestamp"]


def scoring_window(well: str, as_of: str | None) -> tuple[str, list[TelemetryRow]]:
    """The 25-row window ending at ``as_of`` (or the latest row when omitted).

    The payload is ALWAYS exactly 25 rows - the row being scored plus the 24
    before it. A shorter window is an unscorable request and raises rather than
    silently falling back.

    Returns the exact timestamp scored (which echoes ``as_of``) and the window.
    """
    validate_well(well)
    rows = _telemetry_by_well()[well]

    if as_of is None:
        resolved = rows[-1]["timestamp"]
    else:
        # Anything earlier than the earliest scorable as_of is an error naming
        # the literal boundary, never a low-confidence guess.
        if parse_timestamp(as_of) < parse_timestamp(EARLIEST_SCORABLE_AS_OF):
            raise DataError(
                f"as_of {as_of} is before the earliest scorable timestamp "
                f"{EARLIEST_SCORABLE_AS_OF}; there is no 25-row window this early"
            )
        resolved = as_of

    index = next(
        (i for i, row in enumerate(rows) if row["timestamp"] == resolved), None
    )
    if index is None:
        raise DataError(
            f"as_of {resolved} is not a telemetry timestamp for {well}; the data "
            f"runs at 5 s steps from 2026-03-01T00:00:00Z to 00:59:55Z"
        )

    start = index - (SCORING_WINDOW_ROWS - 1)
    if start < 0:
        raise DataError(
            f"as_of {resolved} has only {index + 1} preceding rows; a scorable "
            f"window needs {SCORING_WINDOW_ROWS}. Earliest scorable as_of is "
            f"{EARLIEST_SCORABLE_AS_OF}"
        )

    window = rows[start : index + 1]
    return resolved, window


def telemetry_window(
    well: str, as_of: str | None, channels: Sequence[str] | None
) -> tuple[str, list[dict[str, str]], dict[str, str], float]:
    """Raw telemetry window for one well ending at ``as_of``.

    No scoring, no deployment call. Returns the resolved as_of, the projected
    rows, the current (newest) row, and the cumulative pit change across the
    window (severity, not detection).
    """
    resolved, window = scoring_window(well, as_of)

    selected = list(channels) if channels else ALL_CHANNELS
    unknown = [c for c in selected if c not in ALL_CHANNELS]
    if unknown:
        raise DataError(f"unknown channel(s) {unknown}; valid channels {ALL_CHANNELS}")

    projected: list[dict[str, str]] = []
    for row in window:
        entry: dict[str, str] = {"timestamp": row["timestamp"]}
        for channel in selected:
            entry[channel] = row[channel]
        projected.append(entry)

    current = projected[-1]
    cumulative_pit_change = float(window[-1]["pit_volume_bbl"]) - float(
        window[0]["pit_volume_bbl"]
    )
    return resolved, projected, current, cumulative_pit_change


# Exactly two event types can explain a sensor signature. The rest explain
# nothing, however close in time.
EXPLANATORY_EVENT_TYPES: frozenset[str] = frozenset(
    {"pump_rate_change", "mud_transfer"}
)


def ops_log_entries(
    well: str, as_of: str | None, lookback_minutes: int
) -> list[OpsLogEntry]:
    """Every operations-log entry for a well within the lookback window, each
    tagged with whether it is still active as of the moment.

    An entry is active when ``timestamp <= as_of <= timestamp + duration_min``.
    Instant entries carry duration 0 and are never active. This is the single
    place the log window is read; ``ops_log`` and ``_requires_assessment`` both
    build on it so their views can never diverge.
    """
    validate_well(well)
    resolved = latest_timestamp(well) if as_of is None else as_of
    as_of_dt = parse_timestamp(resolved)
    window_start = as_of_dt - timedelta(minutes=lookback_minutes)

    entries: list[OpsLogEntry] = []
    for row in _ops_log_by_well()[well]:
        entry_dt = parse_timestamp(row["timestamp"])
        if entry_dt < window_start or entry_dt > as_of_dt:
            continue
        duration_min = float(row["duration_min"])
        end_dt = entry_dt + timedelta(minutes=duration_min)
        still_active = duration_min > 0 and entry_dt <= as_of_dt <= end_dt
        minutes_ago = (as_of_dt - entry_dt).total_seconds() / 60.0
        entries.append(
            {
                "timestamp": row["timestamp"],
                "event_type": row["event_type"],
                "detail": row["detail"],
                "duration_min": duration_min,
                "minutes_ago": round(minutes_ago, 2),
                "still_active": still_active,
            }
        )
    return entries


_Entry = TypeVar("_Entry", bound=Mapping[str, object])


def _split_ops_log(
    entries: Sequence[_Entry],
) -> tuple[list[_Entry], list[_Entry]]:
    """Split log entries into ``(explanatory, stale_explanatory)``.

    - explanatory        still-active pump_rate_change or mud_transfer that could
                         account for a flow or pit change right now
    - stale_explanatory  same two types, finished before as_of - history, not a cause

    The seven other event types explain nothing, however close in time, so they
    appear in neither list. THE ONE implementation of this split - ``get_ops_log``
    and ``_requires_assessment`` both call it so their views agree. Generic over the
    entry mapping so it accepts both the typed OpsLogEntry and a plain dict copy.
    """
    explanatory: list[_Entry] = []
    stale_explanatory: list[_Entry] = []
    for entry in entries:
        if entry["event_type"] not in EXPLANATORY_EVENT_TYPES:
            continue
        if entry["still_active"]:
            explanatory.append(entry)
        else:
            stale_explanatory.append(entry)
    return explanatory, stale_explanatory


def ops_log(
    well: str, as_of: str | None, lookback_minutes: int
) -> tuple[list[OpsLogEntry], list[OpsLogEntry], list[OpsLogEntry]]:
    """Operations log entries for a well as of a moment.

    Returns ``(entries, explanatory, stale_explanatory)``:

    - entries            every log entry within the lookback window
    - explanatory        still-active entries that could account for a flow or
                         pit change (only pump_rate_change and mud_transfer)
    - stale_explanatory  same types, finished before as_of - history, not a cause

    An entry is active when ``timestamp <= as_of <= timestamp + duration_min``.
    Instant entries carry duration 0 and are never active.
    """
    entries = ops_log_entries(well, as_of, lookback_minutes)
    explanatory, stale_explanatory = _split_ops_log(entries)
    return entries, explanatory, stale_explanatory

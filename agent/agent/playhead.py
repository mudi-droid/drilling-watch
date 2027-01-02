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
"""The playhead: a cursor into the replayed hour, advanced explicitly rather than
by wall-clock time so every participant sees the identical progression from their
own first message.

    step     counter persisted on disk, starts at 0
    playhead 24 + step * 40, clamped to the last row of the data
    as_of    the timestamp of row ``playhead`` for a well

ONE COUNTER PER PERSON. Each signed-in user has their own file INSIDE the project (not
keyed on the AG-UI thread_id, which the frontend mints fresh on every request, and
not on a shared path like /tmp where two builds would drive the same playhead).
The files live on the running copy's disk: its workers share them, a second replica
does not, and a redeploy or restart starts everyone at step 0.
Acknowledgements, the operator's decisions and the incidents seen at each step live
alongside the step in the same file, cleared by reset.
"""

import contextlib
import fcntl
import json
import os
import tempfile
from pathlib import Path
from typing import Iterator, Mapping, TypedDict

from agent.data_access import row_timestamp_at, telemetry_length
from agent.operator_id import current_operator
from agent.physics import WELL_IDS

# The model needs 24 rows of history, so the earliest scorable row is index 24.
PLAYHEAD_BASE_ROW: int = 24
# ~3 minutes of rig time. At 40 the first kick arrives on message 3 and the mud
# transfer on message 8; at 12 the transfer lands 25 messages deep and nobody
# sees it. Not negotiable.
STEP_ROWS: int = 40

# Intent sentinels. Each control sends an ordinary agent turn carrying exactly one
# of these; the move node fires for that turn only and distinguishes turn kinds by
# the sentinel, never by counting messages.
SENTINEL_NEXT: str = "[[PLAYHEAD:NEXT]]"
SENTINEL_BACK: str = "[[PLAYHEAD:BACK]]"
SENTINEL_RESET: str = "[[PLAYHEAD:RESET]]"

# What an operator can decide about an escalated well. Keep in step with
# frontend_web/src/api/fleet/decisions.ts, which sends these words.
DECISION_SHUT_IN: str = "shut_in"
DECISION_FLOW_CHECK: str = "flow_check"
DECISION_STAND_DOWN: str = "stand_down"
VALID_DECISIONS: frozenset[str] = frozenset(
    {DECISION_SHUT_IN, DECISION_FLOW_CHECK, DECISION_STAND_DOWN}
)


def _last_step() -> int:
    """The highest reachable step: the last row the playhead formula can land on.

    720 rows per well, base 24, step 40 -> steps 0..17 (17 is the last that does
    not clamp). Derived from the data so it never drifts from the CSV.
    """
    last_row = telemetry_length(WELL_IDS[0]) - 1
    # Largest step whose playhead does not exceed the last row.
    return max(0, (last_row - PLAYHEAD_BASE_ROW) // STEP_ROWS)


LAST_STEP: int = _last_step()


def playhead_row(step: int) -> int:
    """Row index for a step, clamped to the end of the data."""
    last_row = telemetry_length(WELL_IDS[0]) - 1
    return min(PLAYHEAD_BASE_ROW + step * STEP_ROWS, last_row)


def as_of_for_step(well: str, step: int) -> str:
    """The timestamp of row ``playhead`` for a well. Stateless: the same step
    always resolves to the same window and the same scores.
    """
    return row_timestamp_at(well, playhead_row(step))


class Decision(TypedDict):
    choice: str
    step: int


class PlayheadState(TypedDict):
    step: int
    acknowledged: dict[str, bool]
    # The operator's newest decision per well.
    decisions: dict[str, Decision]
    # Per well, the incident scored at each step the fleet has been read at, keyed
    # by str(step) because the state is JSON. None means no well event.
    incidents: dict[str, dict[str, str | None]]


def _state_path() -> Path:
    """Where this person's playhead and decisions persist. Derived from the project so
    two builds on one machine do not share a playhead. Overridable with
    DRILLING_STATE_PATH; defaults to ``.drilling_state.json`` inside the package. A
    signed-in user's id goes before the suffix: ``.drilling_state.<id>.json``.
    """
    override = os.environ.get("DRILLING_STATE_PATH")
    path = (
        Path(override) if override else Path(__file__).parent / ".drilling_state.json"
    )
    operator = current_operator()
    return path.with_suffix(f".{operator}{path.suffix}") if operator else path


def _lock_path() -> Path:
    """Sibling lock file for the state file. A dedicated file (not the state file
    itself) so the lock survives the atomic os.replace that swaps the state file.
    """
    return _state_path().with_suffix(".lock")


@contextlib.contextmanager
def _file_lock() -> Iterator[None]:
    """Exclusive lock held ACROSS PROCESSES for the whole read-modify-write.

    The deployed agent runs multiple gunicorn workers (and possibly replicas)
    against one filesystem, so a threading.Lock guards only one process and two
    workers can still interleave - reading the same step and both writing step+1,
    which is exactly how Next skips (4 -> 6) or stalls. fcntl.flock serialises the
    mutation across every worker sharing the file.
    """
    path = _lock_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = open(path, "w")
    try:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        yield
    finally:
        fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        handle.close()


def _default_state() -> PlayheadState:
    return {
        "step": 0,
        "acknowledged": {well: False for well in WELL_IDS},
        "decisions": {},
        "incidents": {},
    }


def _clean_decisions(raw: object) -> dict[str, Decision]:
    """Keep only decisions that are whole and valid. A damaged one is dropped, so
    the operator is asked again rather than shown an approval nobody gave.
    """
    if not isinstance(raw, dict):
        return {}
    clean: dict[str, Decision] = {}
    for well in WELL_IDS:
        item = raw.get(well)
        if not isinstance(item, dict):
            continue
        choice, step = item.get("choice"), item.get("step")
        if choice in VALID_DECISIONS and isinstance(step, int):
            clean[well] = {"choice": choice, "step": step}
    return clean


def _clean_incidents(raw: object) -> dict[str, dict[str, str | None]]:
    if not isinstance(raw, dict):
        return {}
    return {
        well: dict(steps)
        for well, steps in raw.items()
        if well in WELL_IDS and isinstance(steps, dict)
    }


def _read() -> PlayheadState:
    path = _state_path()
    try:
        raw = json.loads(path.read_text())
    except (OSError, ValueError):
        return _default_state()
    step = raw.get("step", 0)
    if not isinstance(step, int) or step < 0:
        step = 0
    step = min(step, LAST_STEP)
    ack_raw = raw.get("acknowledged", {})
    acknowledged = {
        well: bool(ack_raw.get(well, False)) if isinstance(ack_raw, dict) else False
        for well in WELL_IDS
    }
    return {
        "step": step,
        "acknowledged": acknowledged,
        "decisions": _clean_decisions(raw.get("decisions")),
        "incidents": _clean_incidents(raw.get("incidents")),
    }


def _write(state: PlayheadState) -> None:
    """Atomic write: a concurrent reader never sees a half-written file. Write to a
    temp file in the same directory, then os.replace (atomic on POSIX).
    """
    path = _state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w") as handle:
            json.dump(state, handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_name, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp_name)
        raise


def current_step() -> int:
    with _file_lock():
        return _read()["step"]


def acknowledgements() -> dict[str, bool]:
    with _file_lock():
        return dict(_read()["acknowledged"])


def is_acknowledged(well: str) -> bool:
    with _file_lock():
        return _read()["acknowledged"].get(well, False)


def step_forward() -> int:
    """Advance one step, clamped at the last step."""
    with _file_lock():
        state = _read()
        state["step"] = min(state["step"] + 1, LAST_STEP)
        _write(state)
        return state["step"]


def step_back() -> int:
    """Back one step, clamped at 0."""
    with _file_lock():
        state = _read()
        state["step"] = max(state["step"] - 1, 0)
        _write(state)
        return state["step"]


def reset() -> int:
    """Step 0, and clear acknowledgements and decisions."""
    with _file_lock():
        _write(_default_state())
        return 0


def acknowledge(well: str) -> bool:
    """Record that the operator has seen the verdict on a well. The flag is the
    state of record; the agent never sets it on the operator's behalf.
    """
    with _file_lock():
        state = _read()
        state["acknowledged"][well] = True
        _write(state)
        return True


def record_incidents(step: int, incidents: Mapping[str, str | None]) -> None:
    """Remember what each well was scored as at ``step``. ``standing_decision`` uses
    it to tell one continuing incident from two separate ones.
    """
    with _file_lock():
        state = _read()
        for well, incident in incidents.items():
            state["incidents"].setdefault(well, {})[str(step)] = incident
        _write(state)


def record_decision(well: str, choice: str, step: int) -> bool:
    """Record the operator's decision on a well. Returns False, and records nothing,
    unless the decision is about the frame on screen and that frame holds an
    incident. A button pressed on an old frame must not approve a new one.
    """
    if well not in WELL_IDS or choice not in VALID_DECISIONS:
        return False
    with _file_lock():
        state = _read()
        if step != state["step"]:
            return False
        if state["incidents"].get(well, {}).get(str(step)) is None:
            return False
        state["decisions"][well] = {"choice": choice, "step": step}
        # Deciding on a verdict means having seen it.
        state["acknowledged"][well] = True
        _write(state)
        return True


def standing_decision(well: str, step: int) -> Decision | None:
    """The decision that still holds for a well at ``step``, or None to ask again.

    A shut-in stands while the SAME incident continues, so the operator is not asked
    to approve it on every frame. Any frame between that ended the incident, changed
    it, or was never scored breaks it. A flow check or a stand-down answers one
    reading only, so it is asked again at the next step.
    """
    with _file_lock():
        state = _read()
    decision = state["decisions"].get(well)
    if decision is None or decision["step"] > step:
        return None
    if decision["step"] == step:
        return decision
    if decision["choice"] != DECISION_SHUT_IN:
        return None
    seen = state["incidents"].get(well, {})
    incident = seen.get(str(decision["step"]))
    if incident is None:
        return None
    for between in range(decision["step"], step + 1):
        if seen.get(str(between)) != incident:
            return None
    return decision


def last_decision(well: str, step: int) -> tuple[Decision, bool | None] | None:
    """The latest decision on a well from before ``step``, whether or not it still
    holds, so the operator can be reminded of it when asked again. None if there is none.

    The flag says whether the same incident has continued since: False when a frame
    between was quiet or held another incident, None when a frame was never scored and
    so nobody knows. For display only: ``standing_decision`` alone decides what holds.
    """
    with _file_lock():
        state = _read()
    decision = state["decisions"].get(well)
    if decision is None or decision["step"] >= step:
        return None
    seen = state["incidents"].get(well, {})
    frames = [str(frame) for frame in range(decision["step"], step + 1)]
    incidents = {seen[frame] for frame in frames if frame in seen}
    if len(incidents) > 1:
        return decision, False
    return decision, True if all(frame in seen for frame in frames) else None

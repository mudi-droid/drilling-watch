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
"""The Watcher's tools. Phase 1's four are unchanged in signature; get_fleet_status
gains fields, and three new tools drive the playhead and the council.

Every number comes from here; the agent never does arithmetic. State is named by
the single well_state function in agent.physics so prose, table, and map all agree.
The playhead's step -> as_of resolution lives in agent.playhead so every tool that
omits `as_of` scores the frame currently on screen.
"""

from typing import Any

from langchain_core.language_models import BaseChatModel
from langchain_core.tools import BaseTool, tool

from agent.council import run_council
from agent.data_access import (
    _split_ops_log,
    ops_log,
    scoring_window,
    telemetry_window,
)
from agent.data_access import (
    ops_log_entries as _ops_log_entries_by_as_of,
)
from agent.physics import (
    WELL_POSITIONS,
    incident_from_delta_flow,
    readings_trend,
    well_state,
)
from agent.playhead import (
    acknowledge,
    as_of_for_step,
    current_step,
    is_acknowledged,
    last_decision,
    playhead_row,
    record_incidents,
    reset,
    standing_decision,
)
from agent.scoring import score, score_with_explanations

# Lookback for the escalation check. Matches get_ops_log's default deliberately -
# the two must agree, so requires_assessment and the log panel never disagree.
ASSESSMENT_LOOKBACK_MINUTES: int = 15


def ops_log_entries(
    well: str, step: int, lookback_minutes: int
) -> list[dict[str, Any]]:
    """Operations-log entries for a well at a STEP, within the lookback window.

    Thin step -> as_of adapter over the single log reader in data_access, so the
    escalation check and get_ops_log read the log through the same code.
    """
    as_of = as_of_for_step(well, step)
    return [
        dict(entry)
        for entry in _ops_log_entries_by_as_of(well, as_of, lookback_minutes)
    ]


def _on_screen(well: str) -> str:
    """The moment the operator is looking at, for a question that names no time."""
    return as_of_for_step(well, current_step())


def _requires_assessment(well: str, step: int, probability: float) -> bool:
    """Whether THIS frame obliges the council to convene."""
    if probability < 0.5:
        return False
    entries = [dict(entry) for entry in ops_log_entries(well, step, 15)]
    explanatory, _ = _split_ops_log(entries)
    return not explanatory


def _earlier_decision(
    well: str, step: int, window: list[dict[str, str]]
) -> dict[str, Any] | None:
    """What the operator last chose for a well that is being asked about again, and how
    its readings have moved since. ``trend`` is "new_event" when the incident ended or
    changed in between, and None when a frame in between was never read.
    """
    last = last_decision(well, step)
    if last is None:
        return None
    decision, continuing = last
    as_of, then = scoring_window(well, as_of_for_step(well, decision["step"]))
    trend: str | None = None
    if continuing is False:
        trend = "new_event"
    elif continuing:
        trend = readings_trend(then, window)
    return {
        **decision,
        "as_of": as_of,
        "trend": trend,
        "delta_flow_gpm": float(then[-1]["delta_flow_gpm"]),
        "spp_psi": float(then[-1]["spp_psi"]),
    }


@tool
def get_fleet_status(as_of: str | None = None) -> dict[str, Any]:
    """Score all four wells at the playhead (or an explicit ``as_of``). Call this
    first for any "how's the fleet" question, and after every navigation. Makes
    four prediction calls.

    ``as_of`` is an optional ISO 8601 UTC timestamp (e.g. 2026-03-01T00:31:00Z);
    OMIT it to score the frame the playhead is on - that is the normal case. Returns
    a fleet list, one entry per well, each carrying the probability, well_event,
    incident, state word, the key channels, the static map position, and the Phase 2
    fields: step, playhead, acknowledged, requires_assessment, and decision, which is
    what the operator chose for that well or null, and earlier_decision, what they chose
    at an earlier step when it no longer holds (all computed in code). ``on_screen`` is
    false when ``as_of`` names another moment; decisions are left out then, and the
    screen stays where it is.
    """
    # No explicit as_of means "the frame on screen": resolve it from the playhead
    # step rather than the latest row. An explicit as_of still overrides for the
    # time-travel questions Phase 1 answered.
    step = current_step()
    # A question can name the very moment on screen. That's still the frame on screen.
    first_well = next(iter(WELL_POSITIONS))
    if as_of is not None and (
        scoring_window(first_well, as_of)[0] == as_of_for_step(first_well, step)
    ):
        as_of = None
    fleet: list[dict[str, Any]] = []
    windows: dict[str, list[dict[str, str]]] = {}
    for well in WELL_POSITIONS:
        well_as_of = as_of if as_of is not None else as_of_for_step(well, step)
        resolved, window = scoring_window(well, well_as_of)
        windows[well] = window
        probability = score(well, window)
        state = well_state(window, probability)
        well_event = probability >= 0.5
        current = window[-1]
        delta_flow = float(current["delta_flow_gpm"])
        latitude, longitude = WELL_POSITIONS[well]
        fleet.append(
            {
                "well": well,
                "as_of": resolved,
                "step": step,
                "playhead": playhead_row(step),
                "probability": round(probability, 3),
                "well_event": well_event,
                "incident": incident_from_delta_flow(well_event, delta_flow),
                "state": state,
                "delta_flow_gpm": delta_flow,
                "pit_rate_bbl_per_min": float(current["pit_rate_bbl_per_min"]),
                "spp_psi": float(current["spp_psi"]),
                "gas_units": float(current["gas_units"]),
                "acknowledged": is_acknowledged(well),
                "requires_assessment": _requires_assessment(well, step, probability),
                "latitude": latitude,
                "longitude": longitude,
            }
        )
    # Only the frame on screen counts toward a standing decision; a question about
    # another moment must not rewrite what was seen at this one.
    if as_of is None:
        record_incidents(step, {entry["well"]: entry["incident"] for entry in fleet})
    for entry in fleet:
        decision = standing_decision(entry["well"], step) if as_of is None else None
        entry["decision"] = decision and {
            **decision,
            "as_of": as_of_for_step(entry["well"], decision["step"]),
        }
        entry["earlier_decision"] = (
            _earlier_decision(entry["well"], step, windows[entry["well"]])
            if as_of is None and decision is None and entry["requires_assessment"]
            else None
        )
    return {"fleet": fleet, "on_screen": as_of is None}


@tool
def score_well(well: str, as_of: str | None = None) -> dict[str, Any]:
    """Score one well at ``as_of`` (default: the step on screen) with prediction explanations.

    ``well`` is GUY-001 through GUY-004. ``as_of`` is an optional ISO 8601 UTC
    timestamp; omit for the step on screen. Call repeatedly with different
    ``as_of`` values to narrate how a probability ramped through onset. Returns
    the resolved as_of, probability, signed explanations (negative argues AGAINST
    a well event), and matched_rows (always 25 for a scorable as_of).
    """
    resolved, window = scoring_window(well, as_of or _on_screen(well))
    probability, explanations = score_with_explanations(well, window)
    return {
        "as_of": resolved,
        "probability": round(probability, 3),
        "explanations": explanations,
        "matched_rows": len(window),
    }


@tool
def get_well_telemetry(
    well: str, as_of: str | None = None, channels: list[str] | None = None
) -> dict[str, Any]:
    """Raw telemetry window for one well ending at ``as_of``, all six channels
    including the three the model does not see (flow_out_gpm, gas_units,
    pit_volume_bbl). No scoring, no deployment call.

    ``well`` is GUY-001 through GUY-004. ``as_of`` is an optional ISO 8601 UTC
    timestamp; omit for the step on screen. ``channels`` is an optional subset; omit or
    pass empty for all six. Returns the resolved as_of, the rows, the current
    (newest) reading, and the cumulative pit change across the window (severity,
    not detection).
    """
    resolved, rows, current, cumulative = telemetry_window(
        well, as_of or _on_screen(well), channels
    )
    return {
        "as_of": resolved,
        "rows": rows,
        "current": current,
        "cumulative_pit_change_bbl": round(cumulative, 3),
    }


@tool
def get_ops_log(
    well: str, as_of: str | None = None, lookback_minutes: int = 15
) -> dict[str, Any]:
    """Operations log entries for a well as of a moment. THE MODEL CANNOT SEE
    THIS - it is how you tell a commanded operation from a formation event.

    ``well`` is GUY-001 through GUY-004. ``as_of`` is an optional ISO 8601 UTC
    timestamp; omit for the step on screen. ``lookback_minutes`` defaults to 15 and stays
    wider than the scoring window on purpose so an operation already under way is
    visible.

    An entry is active when timestamp <= as_of <= timestamp + duration_min;
    instant entries carry 0 and are never active. Returns all entries in the
    window, plus explanatory (still-active pump_rate_change or mud_transfer that
    could account for a flow or pit change) and stale_explanatory (same types,
    finished before as_of - history, not a cause) as SEPARATE lists.
    """
    entries, explanatory, stale_explanatory = ops_log(
        well, as_of or _on_screen(well), lookback_minutes
    )
    return {
        "entries": entries,
        "explanatory": explanatory,
        "stale_explanatory": stale_explanatory,
    }


def _make_assess_incident(llm: BaseChatModel) -> BaseTool:
    """Bind the council tool to the LLM. One LLM call (tagged nostream) produces
    both positions; the deterministic renderer builds the card and the Well Control
    veto is applied in code.
    """

    @tool
    def assess_incident(well: str) -> dict[str, Any]:
        """Convene the two-person council on a well the model has flagged. Call this
        for any well whose requires_assessment is true, in the same turn.

        ``well`` is GUY-001 through GUY-004. Re-scores and re-reads the log at the
        current frame so the brief cites current values. Returns ``brief`` (the
        rendered card) and ``verdict`` (incident, probability, urgency, company_man,
        well_control, actions, veto_applied, ops_log_explains, step). A routine
        verdict carries no panel; immediate or elevated does.
        """
        step = current_step()
        as_of = as_of_for_step(well, step)
        resolved, window = scoring_window(well, as_of)
        probability, explanations = score_with_explanations(well, window)
        well_event = probability >= 0.5
        delta_flow = float(window[-1]["delta_flow_gpm"])
        incident = incident_from_delta_flow(well_event, delta_flow) or well_state(
            window, probability
        )
        state_word = well_state(window, probability)
        entries, explanatory, stale_explanatory = ops_log(
            well, as_of, ASSESSMENT_LOOKBACK_MINUTES
        )
        brief, verdict = run_council(
            llm,
            well=well,
            step=step,
            incident=incident,
            probability=probability,
            state_word=state_word,
            window=window,
            explanations=explanations,
            explanatory=explanatory,
            stale_explanatory=stale_explanatory,
        )
        return {"brief": brief, "verdict": verdict}

    return assess_incident


@tool
def acknowledge_incident(well: str) -> dict[str, Any]:
    """Record that the operator has seen the verdict on a well. This flag is the
    state of record - the agent never decides on the operator's behalf. Persisted
    alongside the playhead, cleared by reset_fleet.

    ``well`` is GUY-001 through GUY-004. Returns the acknowledged flag.
    """
    return {"well": well, "acknowledged": acknowledge(well)}


@tool
def reset_fleet() -> dict[str, Any]:
    """Set the playhead step to 0 and clear acknowledgements. Returns the new step."""
    return {"step": reset()}


@tool
def get_shift_handover() -> dict[str, Any]:
    """Where each well stands at the step on screen, for a handover to the next crew.
    Call this when the operator asks for a handover or a note for the next shift.

    Returns ``step`` and ``wells``, with wells that still need a decision first. Each
    well carries its state, readings, ``needs_decision``, ``latest_decision`` (with
    ``still_holds``) and ``crew_activity``, the running operations that explain it.
    """
    step = current_step()
    wells: list[dict[str, Any]] = []
    for row in get_fleet_status.func()["fleet"]:  # type: ignore[attr-defined]
        well = row["well"]
        latest: dict[str, Any] | None = None
        if row["decision"]:
            latest = {
                "choice": row["decision"]["choice"],
                "step": row["decision"]["step"],
                "still_holds": True,
            }
        elif (last := last_decision(well, step)) is not None:
            latest = {**last[0], "still_holds": False}
        _, active, _ = ops_log(well, row["as_of"], ASSESSMENT_LOOKBACK_MINUTES)
        wells.append(
            {
                "well": well,
                "as_of": row["as_of"],
                "state": row["state"],
                "probability": row["probability"],
                "delta_flow_gpm": row["delta_flow_gpm"],
                "pit_rate_bbl_per_min": row["pit_rate_bbl_per_min"],
                "spp_psi": row["spp_psi"],
                "needs_decision": row["requires_assessment"] and not row["decision"],
                "latest_decision": latest,
                "crew_activity": active,
            }
        )
    wells.sort(key=lambda entry: not entry["needs_decision"])
    return {"step": step, "wells": wells}


def build_agent_tools(llm: BaseChatModel) -> list[BaseTool]:
    """All eight tools. The council tool closes over ``llm``; the rest are static."""
    return [
        get_fleet_status,
        score_well,
        get_well_telemetry,
        get_ops_log,
        _make_assess_incident(llm),
        acknowledge_incident,
        reset_fleet,
        get_shift_handover,
    ]

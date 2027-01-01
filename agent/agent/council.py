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
"""The two-member council.

One LLM call produces both expert positions; a deterministic renderer builds the
card and applies the Well Control veto IN CODE. The model is never asked to
reconcile the two members - it would split the difference, and averaging a
well-control call is how you get a confident "elevated" on a well that needed
shutting in.

Urgency is a CLOSED LIST of three actions:

    immediate   shut in now. Formation event with nothing in the log to account for it.
    elevated    stop and confirm - flow check, watch the pit over the next few minutes.
    routine     stand down. The log accounts for the readings.
"""

import json
import statistics
from typing import Any, Mapping, Sequence

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import HumanMessage, SystemMessage

# CLOSED LIST. Three values, each naming an ACTION rather than a feeling.
URGENCY_IMMEDIATE = "immediate"
URGENCY_ELEVATED = "elevated"
URGENCY_ROUTINE = "routine"
VALID_URGENCIES = {URGENCY_IMMEDIATE, URGENCY_ELEVATED, URGENCY_ROUTINE}

# A well earns a verdict panel only at immediate or elevated. Routine wells stay
# in the fleet table with their state word and no verdict.
VERDICT_URGENCIES = {URGENCY_IMMEDIATE, URGENCY_ELEVATED}

COUNCIL_SYSTEM_PROMPT = """\
You are two experts on a wellsite drilling council, judging ONE well at ONE moment.
Return BOTH positions in a single JSON object. Do not reconcile them - each speaks
only for their own role; the final urgency is decided outside you, in code.

Urgency is a CLOSED LIST of exactly three values, each an ACTION:
  immediate  - shut in now: a formation event with nothing in the log to account for it
  elevated   - stop and confirm: flow check, watch the pit over the next few minutes
  routine    - stand down: the operations log accounts for the readings
Never use "high", "medium", "critical", or "warning".

MEMBERS:
- Company Man: the operator's decision-maker at the wellsite. Balances cost, schedule
  and safety; reads the operations log first and defaults to stopping to confirm.
- Well Control Specialist: the well-control authority. Judges purely on well-control
  risk, ignoring cost and schedule. Returns "immediate" for an unexplained formation
  influx or loss.

You are given: the model probability, the physics state word, the key telemetry, the
top model explanations, and whether a still-active ops-log entry explains the readings.
A high probability with NO explanatory log entry is a formation event. A reading the log
explains is routine however large the pit gain.

Return ONLY a JSON object, no prose, with exactly these keys:
{
  "company_man": {"urgency": "<one of the three>", "opinion": "<one sentence, <=20 words>"},
  "well_control": {"urgency": "<one of the three>", "opinion": "<one sentence, <=20 words>"}
}
"""


class CouncilError(Exception):
    """Raised when the council's positions cannot be parsed into a verdict."""


def _median(window: list[dict[str, str]], column: str) -> float:
    return statistics.median(float(row[column]) for row in window)


def _coerce_urgency(value: Any) -> str:
    text = str(value or "").strip().lower()
    return text if text in VALID_URGENCIES else URGENCY_ELEVATED


def _parse_positions(raw: str) -> tuple[dict[str, str], dict[str, str]]:
    """Parse the single JSON object into the two members' positions."""
    text = raw.strip()
    # Tolerate a fenced block if the model wrapped the JSON.
    if text.startswith("```"):
        text = text.strip("`")
        if text.lstrip().lower().startswith("json"):
            text = text.lstrip()[4:]
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1:
        raise CouncilError(f"council returned no JSON object: {raw!r}")
    try:
        parsed = json.loads(text[start : end + 1])
    except ValueError as exc:
        raise CouncilError(f"council JSON did not parse: {raw!r}") from exc
    cm = parsed.get("company_man", {})
    wc = parsed.get("well_control", {})
    if not isinstance(cm, dict) or not isinstance(wc, dict):
        raise CouncilError(f"council JSON missing member positions: {raw!r}")
    company_man = {
        "urgency": _coerce_urgency(cm.get("urgency")),
        "opinion": str(cm.get("opinion", "")).strip(),
    }
    well_control = {
        "urgency": _coerce_urgency(wc.get("urgency")),
        "opinion": str(wc.get("opinion", "")).strip(),
    }
    return company_man, well_control


def _apply_veto(company_man: str, well_control: str) -> tuple[str, bool]:
    """The Well Control veto, applied IN CODE. If the specialist says "immediate",
    final urgency is "immediate" regardless of anything else. Otherwise the more
    urgent of the two positions stands - never an average.
    """
    if well_control == URGENCY_IMMEDIATE:
        return URGENCY_IMMEDIATE, company_man != URGENCY_IMMEDIATE
    order = {URGENCY_ROUTINE: 0, URGENCY_ELEVATED: 1, URGENCY_IMMEDIATE: 2}
    final = company_man if order[company_man] >= order[well_control] else well_control
    return final, False


def _summarise_explanations(explanations: list[dict[str, Any]]) -> str:
    """Plain-language, sign-aware summary of the top model explanations."""
    if not explanations:
        return "no explanations returned"
    parts: list[str] = []
    for item in explanations[:3]:
        feature = str(item.get("feature", "")).strip()
        qual = str(item.get("qualitative_strength", "")).strip()
        strength = item.get("strength")
        direction = ""
        if isinstance(strength, (int, float)):
            direction = "for" if strength >= 0 else "against"
        label = feature or "feature"
        parts.append(f"{label} ({qual} {direction})".strip())
    return "; ".join(parts)


def _ops_summary(
    explanatory: Sequence[Mapping[str, Any]], stale: Sequence[Mapping[str, Any]]
) -> str:
    """One line describing what the log does and does not explain."""
    if explanatory:
        entry = explanatory[0]
        return (
            f"{entry['event_type']} still active ({entry['detail']}) - accounts for "
            f"the reading"
        )
    if stale:
        entry = stale[0]
        return (
            f"{entry['event_type']} finished {entry['minutes_ago']:.0f} min ago "
            f"({entry['detail']}) - history, not a live cause"
        )
    return "nothing in the log accounts for this"


def render_verdict(
    *,
    well: str,
    step: int,
    incident: str,
    probability: float,
    window: list[dict[str, str]],
    explanations: list[dict[str, Any]],
    explanatory: Sequence[Mapping[str, Any]],
    stale_explanatory: Sequence[Mapping[str, Any]],
    company_man: dict[str, str],
    well_control: dict[str, str],
) -> tuple[str, dict[str, Any]]:
    """Deterministic renderer: build the brief and the verdict dict, veto in code.

    Returns ``(brief, verdict)``. ``brief`` is the markdown card; ``verdict`` is the
    structured object the UI keys panels off.
    """
    final_urgency, veto_applied = _apply_veto(
        company_man["urgency"], well_control["urgency"]
    )
    ops_log_explains = bool(explanatory)

    delta_flow = round(_median(window, "delta_flow_gpm"), 1)
    spp = round(_median(window, "spp_psi"))
    pit_change = round(
        float(window[-1]["pit_volume_bbl"]) - float(window[0]["pit_volume_bbl"]), 1
    )

    veto_note = "  (Well Control veto applied)" if veto_applied else ""
    top_explanations = _summarise_explanations(explanations)
    ops_summary = _ops_summary(explanatory, stale_explanatory)

    actions = _recommended_actions(final_urgency, incident, ops_log_explains)

    brief = (
        f"## {incident} - {well} | step {step}\n"
        f"Model: {probability:.3f}   Urgency: {final_urgency}{veto_note}\n"
        f"\n"
        f"### Evidence\n"
        f"- telemetry: delta flow {delta_flow} gpm - SPP {spp} psi - "
        f"pit {pit_change} bbl\n"
        f"- model: {top_explanations}\n"
        f"- operations log: {ops_summary}\n"
        f"\n"
        f"### Expert view\n"
        f"- **Company Man:** {company_man['opinion']}\n"
        f"- **Well Control Specialist:** {well_control['opinion']}\n"
        f"\n"
        f"### Recommended action\n"
        f"1. {actions[0]}\n"
        f"2. {actions[1]}\n"
        f"3. {actions[2]}\n"
    )

    verdict: dict[str, Any] = {
        "well": well,
        "incident": incident,
        "probability": round(probability, 3),
        "urgency": final_urgency,
        "company_man": company_man["opinion"],
        "well_control": well_control["opinion"],
        "actions": actions,
        "veto_applied": veto_applied,
        "ops_log_explains": ops_log_explains,
        "step": step,
        # Each member's own call, so the operator can see who disagreed.
        "company_man_urgency": company_man["urgency"],
        "well_control_urgency": well_control["urgency"],
        # The newest reading, which is what the chart and the tabs show. The brief
        # above uses medians over the window instead.
        "delta_flow_gpm": float(window[-1]["delta_flow_gpm"]),
        "spp_psi": float(window[-1]["spp_psi"]),
    }
    return brief, verdict


def _recommended_actions(
    urgency: str, incident: str, ops_log_explains: bool
) -> list[str]:
    """Three graded actions: do X now, if no improvement do Y, if Y fails escalate."""
    if urgency == URGENCY_IMMEDIATE:
        return [
            "Shut in the well now - space out, close the annular, and read shut-in pressures.",
            "If pressures do not stabilise, close the pipe rams and monitor casing pressure.",
            "If control is not regained, escalate to the well-control response plan and notify the OIM.",
        ]
    if urgency == URGENCY_ELEVATED:
        return [
            "Stop drilling and run a flow check - watch the pit and returns for two minutes.",
            "If the imbalance persists, shut in on a hard close and read pressures.",
            "If shut-in pressures build, escalate to the well-control specialist and the OIM.",
        ]
    return [
        "Stand down - the operations log accounts for the readings; keep drilling.",
        "If the readings drift beyond the logged operation, re-run a flow check.",
        "If a genuine imbalance appears, convene the council again and re-assess.",
    ]


def run_council(
    llm: BaseChatModel,
    *,
    well: str,
    step: int,
    incident: str,
    probability: float,
    state_word: str,
    window: list[dict[str, str]],
    explanations: list[dict[str, Any]],
    explanatory: Sequence[Mapping[str, Any]],
    stale_explanatory: Sequence[Mapping[str, Any]],
) -> tuple[str, dict[str, Any]]:
    """Convene the council: one nostream LLM call for both positions, then the
    deterministic renderer and the code veto.

    THE LLM CALL MUST BE TAGGED "nostream". It runs inside a tool, so its reply is
    a plain AIMessage; LangGraph would surface that as a message event from inside a
    tool and the DataRobot AG-UI adapter accepts only AIMessageChunk, ToolMessage
    and HumanMessage - anything else raises "ValueError: Invalid message event" and
    takes the whole turn down. The tag keeps the reply out of the message stream.
    """
    delta_flow = round(_median(window, "delta_flow_gpm"), 1)
    spp = round(_median(window, "spp_psi"))
    pit_change = round(
        float(window[-1]["pit_volume_bbl"]) - float(window[0]["pit_volume_bbl"]), 1
    )
    facts = {
        "well": well,
        "incident": incident,
        "probability": round(probability, 3),
        "state_word": state_word,
        "delta_flow_gpm": delta_flow,
        "spp_psi": spp,
        "pit_change_bbl": pit_change,
        "top_explanations": _summarise_explanations(explanations),
        "log_explains_reading": bool(explanatory),
        "finished_operations_nearby": [e["event_type"] for e in stale_explanatory],
    }
    messages = [
        SystemMessage(content=COUNCIL_SYSTEM_PROMPT),
        HumanMessage(content=json.dumps(facts)),
    ]
    reply = llm.invoke(messages, config={"tags": ["nostream"]})
    raw = reply.content if isinstance(reply.content, str) else str(reply.content)
    company_man, well_control = _parse_positions(raw)

    return render_verdict(
        well=well,
        step=step,
        incident=incident,
        probability=probability,
        window=window,
        explanations=explanations,
        explanatory=explanatory,
        stale_explanatory=stale_explanatory,
        company_man=company_man,
        well_control=well_control,
    )

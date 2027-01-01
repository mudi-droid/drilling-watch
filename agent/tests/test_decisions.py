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
"""The operator's decisions: what gets recorded, and how long it stands."""

import json
from pathlib import Path

import pytest
from langchain_core.messages import AIMessage, HumanMessage

from agent import playhead
from agent.move_node import move_node


@pytest.fixture(autouse=True)
def state_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "state.json"
    monkeypatch.setenv("DRILLING_STATE_PATH", str(path))
    return path


def _at(step: int) -> None:
    playhead.reset()
    for _ in range(step):
        playhead.step_forward()


def _press(text: str) -> None:
    move_node(
        {"messages": [HumanMessage("earlier"), AIMessage("ok"), HumanMessage(text)]}
    )


def test_a_button_records_the_decision_in_code():
    _at(3)
    playhead.record_incidents(3, {"GUY-004": "kick"})
    _press("[[DECISION:shut_in:GUY-004:3]]")
    assert playhead.standing_decision("GUY-004", 3) == {"choice": "shut_in", "step": 3}
    assert playhead.is_acknowledged("GUY-004")
    assert playhead.current_step() == 3


@pytest.mark.parametrize(
    "text",
    [
        "[[DECISION:shut_in:GUY-004:2]]",  # an older frame
        "[[DECISION:shut_in:GUY-001:3]]",  # a well with no incident
        "[[DECISION:explode:GUY-004:3]]",  # not a choice
        "[[DECISION:shut_in:GUY-009:3]]",  # not a well
        "What does [[DECISION:shut_in:GUY-004:3]] do?",  # a question
    ],
)
def test_nothing_is_recorded_when_it_should_not_be(text: str):
    _at(3)
    playhead.record_incidents(3, {"GUY-004": "kick", "GUY-001": None})
    _press(text)
    for well in ("GUY-001", "GUY-004"):
        assert playhead.standing_decision(well, 3) is None


def test_a_shut_in_stands_while_the_same_incident_continues():
    _at(3)
    for step in (3, 4, 5):
        playhead.record_incidents(step, {"GUY-004": "kick"})
    assert playhead.record_decision("GUY-004", "shut_in", 3)
    assert playhead.standing_decision("GUY-004", 5) is not None
    assert playhead.standing_decision("GUY-004", 2) is None


@pytest.mark.parametrize("between", [None, "lost_circulation", "unseen"])
def test_a_shut_in_ends_with_its_incident(between: str | None):
    _at(3)
    playhead.record_incidents(3, {"GUY-004": "kick"})
    playhead.record_decision("GUY-004", "shut_in", 3)
    if between != "unseen":
        playhead.record_incidents(4, {"GUY-004": between})
    playhead.record_incidents(5, {"GUY-004": "kick"})
    assert playhead.standing_decision("GUY-004", 5) is None


@pytest.mark.parametrize("choice", ["flow_check", "stand_down"])
def test_other_decisions_answer_one_reading(choice: str):
    _at(3)
    playhead.record_incidents(3, {"GUY-004": "kick"})
    playhead.record_incidents(4, {"GUY-004": "kick"})
    playhead.record_decision("GUY-004", choice, 3)
    assert playhead.standing_decision("GUY-004", 3) is not None
    assert playhead.standing_decision("GUY-004", 4) is None


def test_reset_clears_decisions():
    _at(3)
    playhead.record_incidents(3, {"GUY-004": "kick"})
    playhead.record_decision("GUY-004", "shut_in", 3)
    _press(playhead.SENTINEL_RESET)
    assert playhead.standing_decision("GUY-004", 3) is None


def test_a_state_file_from_before_decisions_still_loads(state_file: Path):
    state_file.write_text(json.dumps({"step": 2, "acknowledged": {"GUY-001": True}}))
    assert playhead.current_step() == 2
    assert playhead.standing_decision("GUY-001", 2) is None


def test_a_damaged_decision_is_dropped(state_file: Path):
    state_file.write_text(
        json.dumps(
            {"step": 2, "decisions": {"GUY-004": {"choice": "maybe", "step": 2}}}
        )
    )
    assert playhead.standing_decision("GUY-004", 2) is None


def test_fleet_status_carries_the_decision(monkeypatch: pytest.MonkeyPatch):
    from agent import tools

    monkeypatch.setattr(
        tools, "score", lambda well, _: 0.99 if well == "GUY-004" else 0.02
    )
    _at(11)
    fleet = {w["well"]: w for w in tools.get_fleet_status.invoke({})["fleet"]}
    assert fleet["GUY-004"]["decision"] is None
    _press("[[DECISION:shut_in:GUY-004:11]]")
    fleet = {w["well"]: w for w in tools.get_fleet_status.invoke({})["fleet"]}
    assert fleet["GUY-004"]["decision"] == {
        "choice": "shut_in",
        "step": 11,
        "as_of": "2026-03-01T00:38:40Z",
    }
    assert fleet["GUY-001"]["decision"] is None

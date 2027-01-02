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
"""A question about one well that names no time is about the step on screen."""

from pathlib import Path
from typing import Any

import pytest

from agent import playhead, tools

WELL = "GUY-004"
NAMED = "2026-03-01T00:31:00Z"


@pytest.fixture(autouse=True)
def step_four(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> str:
    monkeypatch.setenv("DRILLING_STATE_PATH", str(tmp_path / "state.json"))
    monkeypatch.setattr(tools, "score_with_explanations", lambda *_: (0.5, []))
    for _ in range(4):
        playhead.step_forward()
    return playhead.as_of_for_step(WELL, 4)


@pytest.mark.parametrize("name", ["score_well", "get_well_telemetry"])
def test_as_of_follows_the_step(name: str, step_four: str) -> None:
    tool: Any = getattr(tools, name)
    assert tool.invoke({"well": WELL})["as_of"] == step_four
    assert tool.invoke({"well": WELL, "as_of": NAMED})["as_of"] == NAMED


def test_ops_log_follows_the_step(step_four: str) -> None:
    log: Any = tools.get_ops_log
    on_screen = log.invoke({"well": "GUY-001"})
    assert on_screen == log.invoke({"well": "GUY-001", "as_of": step_four})
    assert [e["event_type"] for e in on_screen["explanatory"]] == ["pump_rate_change"]

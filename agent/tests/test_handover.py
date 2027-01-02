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
from pathlib import Path
from typing import Any

import pytest

from agent import tools


def test_handover(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("DRILLING_STATE_PATH", str(tmp_path / "state.json"))
    monkeypatch.setattr(tools, "score", lambda *_: 0.02)
    handover: Any = tools.get_shift_handover
    result = handover.invoke({})
    assert result["step"] == 0
    assert len(result["wells"]) == 4
    assert not any(well["needs_decision"] for well in result["wells"])

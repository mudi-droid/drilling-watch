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
"""Two people using one app must not see or change each other's hour."""

import json
from pathlib import Path
from typing import Any, Iterator

import jwt
import pytest
from langchain_core.messages import HumanMessage
from langgraph.graph import END, START, MessagesState, StateGraph
from nat.builder.context import ContextState
from nat.runtime.user_metadata import RequestAttributes
from starlette.datastructures import Headers

from agent import playhead
from agent.move_node import move_node

KEY = "a-test-signing-key-that-is-long-enough"
HEADER = "x-datarobot-authorization-context"


@pytest.fixture(autouse=True)
def state_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    monkeypatch.setenv("DRILLING_STATE_PATH", str(tmp_path / "state.json"))
    monkeypatch.setenv("SESSION_SECRET_KEY", KEY)
    token = ContextState().metadata.set(RequestAttributes())
    yield tmp_path
    ContextState().metadata.reset(token)


def _headers(headers: dict[str, str]) -> None:
    request = RequestAttributes()
    request._request.headers = Headers(headers)
    ContextState().metadata.set(request)


def _sign_in(
    user: str, *, app_user: str = "1", key: str = KEY, provider: str = "datarobot_user"
) -> None:
    """What the app's server sends: see get_agent_headers in fastapi_server."""
    payload: dict[str, Any] = {
        "user": {"id": app_user, "email": "someone@example.com"},
        "identities": [
            {
                "id": "1",
                "type": "datarobot",
                "provider_type": provider,
                "provider_user_id": user,
            }
        ],
        "metadata": {"dr_ctx": {"api_key": "not-a-real-key"}},
    }
    _headers({HEADER: jwt.encode(payload, key, algorithm="HS256")})


def _press(text: str) -> None:
    move_node({"messages": [HumanMessage(text)]})


def test_two_people_have_their_own_clock_and_decisions():
    _sign_in("ana")
    for _ in range(3):
        _press("[[PLAYHEAD:NEXT]]")
    playhead.record_incidents(3, {"GUY-004": "kick"})
    _press("[[DECISION:shut_in:GUY-004:3]]")

    _sign_in("ben")
    assert playhead.current_step() == 0
    assert playhead.last_decision("GUY-004", 17) is None
    assert not playhead.is_acknowledged("GUY-004")
    _press("[[PLAYHEAD:NEXT]]")
    _press("[[PLAYHEAD:RESET]]")

    _sign_in("ana")
    assert playhead.current_step() == 3
    assert playhead.standing_decision("GUY-004", 3) == {"choice": "shut_in", "step": 3}


def test_the_same_person_is_recognised_with_a_new_app_database():
    """The app numbers its users afresh in a new database."""
    _sign_in("ana", app_user="1")
    playhead.step_forward()
    _sign_in("ben", app_user="1")
    assert playhead.current_step() == 0
    _sign_in("ana", app_user="2")
    assert playhead.current_step() == 1


@pytest.mark.parametrize("how", ["wrong key", "plain header", "signed out"])
def test_nobody_can_claim_to_be_someone_else(how: str):
    _sign_in("ana")
    playhead.step_forward()
    if how == "wrong key":
        _sign_in("ana", key="some-other-signing-key-that-is-long")
    elif how == "plain header":
        _headers({"x-datarobot-user-id": "ana", "x-untrusted-user": "ana"})
    else:
        _headers({})
    assert playhead.current_step() == 0


def test_nothing_private_is_saved(state_dir: Path):
    _sign_in("ana@example.com", provider="datarobot_ext_email")
    playhead.step_forward()
    files = list(state_dir.iterdir())
    assert len(files) == 2  # the state and its lock
    saved = " ".join(f.name + f.read_text() for f in files)
    assert "ana" not in saved and "example.com" not in saved
    assert "not-a-real-key" not in saved
    state = next(f for f in files if f.suffix == ".json")
    assert set(json.loads(state.read_text())) == set(playhead._default_state())


async def test_the_graph_runs_as_the_person_who_asked():
    """LangGraph runs these steps on other threads."""
    seen: list[int] = []

    def look(state: MessagesState) -> MessagesState:
        seen.append(playhead.current_step())
        return state

    graph = StateGraph(MessagesState)
    graph.add_node("move", move_node)
    graph.add_node("look", look)
    graph.add_edge(START, "move")
    graph.add_edge("move", "look")
    graph.add_edge("look", END)
    app = graph.compile()
    for user, text in [
        ("ana", "[[PLAYHEAD:NEXT]]"),
        ("ana", "[[PLAYHEAD:NEXT]]"),
        ("ben", "[[PLAYHEAD:NEXT]]"),
        ("ana", "How are the wells?"),
    ]:
        _sign_in(user)
        await app.ainvoke({"messages": [HumanMessage(text)]})
    assert seen == [1, 2, 1, 2]

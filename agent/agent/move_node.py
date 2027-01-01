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
"""The move node: advances, rewinds, or resets the playhead at the START of a turn,
and ONLY when the turn carried the matching intent sentinel, so the watcher scores
the new frame in the same turn.

Why a node and not a tool: inside a tool the move skips a step when a turn calls
that tool twice, and stalls when a turn answers a follow-up without calling it. A
node runs exactly once per turn regardless of how the agent used its tools.

Why the LATEST human message and never the first: the adapter passes the whole
conversation in state["messages"], so a helper that returns the first HumanMessage
re-reads the OPENING message every turn - if that opening carried the advance
sentinel, every later turn would advance too, including Back. We walk
``reversed(messages)`` and match the sentinel on the newest human turn only.
"""

import re
from typing import Any

from langchain_core.messages import HumanMessage
from langgraph.graph import MessagesState

from agent.playhead import (
    SENTINEL_BACK,
    SENTINEL_NEXT,
    SENTINEL_RESET,
    record_decision,
    reset,
    step_back,
    step_forward,
)

# A decision button's turn: [[DECISION:<choice>:<well>:<step>]]. The whole message,
# not a part of it, so quoting one in a question never records anything.
_DECISION = re.compile(r"\s*\[\[DECISION:([a-z_]+):([A-Z0-9-]+):(\d+)\]\]\s*")


def _message_text(message: Any) -> str:
    content = getattr(message, "content", "")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict) and isinstance(block.get("text"), str):
                parts.append(block["text"])
        return " ".join(parts)
    return str(content)


def _latest_human_text(messages: list[Any]) -> str:
    """The text of the NEWEST human message, or "" if there is none."""
    for message in reversed(messages):
        if isinstance(message, HumanMessage):
            return _message_text(message)
    return ""


def move_node(state: MessagesState) -> MessagesState:
    """Runs before the watcher. Moves the playhead one step forward or back, or
    resets it - and ONLY when the newest human turn carried the matching sentinel.
    A typed question leaves the step untouched. A decision button's turn records the
    operator's decision here, in code, so an approval never depends on the LLM
    choosing to call a tool.

    Running first means the watcher's get_fleet_status in the same turn scores the
    NEW frame, so pressing Next reports the next frame immediately instead of
    lagging a click. Returns no message updates: the buttons repaint panels through
    the watcher's tool results, not through this node.
    """
    messages: list[Any] = list(state.get("messages", []))
    text = _latest_human_text(messages)

    # Distinguish turn kinds by the sentinel, never by counting messages. Reset is
    # checked first so a control can never be mistaken for another.
    if SENTINEL_RESET in text:
        reset()
    elif SENTINEL_NEXT in text:
        step_forward()
    elif SENTINEL_BACK in text:
        step_back()
    elif decision := _DECISION.fullmatch(text):
        choice, well, step = decision.groups()
        record_decision(well, choice, int(step))

    return {"messages": []}

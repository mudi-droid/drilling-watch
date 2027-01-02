# Shift handover note

Add one feature to Drilling Watch: a note the operator can hand to the next crew.

When the operator asks "Write the handover for the next shift", the agent says where each
well stands at the step on screen: its state, the latest decision, and what to watch.

Everything you need is in this file. Build it without asking questions, and don't deploy.

## What to change

Change only `agent/agent/tools.py`, `agent/agent/myagent.py` and one line in
`frontend_web/src/components/custom/WatcherMessages.tsx`, and add one test. Don't touch
the scoring, the council, or the rules for when a decision is needed. Add no packages.

### 1. Add a tool: `get_shift_handover`

In `agent/agent/tools.py`, add a tool that takes no arguments and returns:

- `step`: the step on screen
- `wells`: one entry for each of the four wells

Each entry has:

| Field | What it holds |
|---|---|
| `well`, `as_of`, `state`, `probability` | From the fleet status |
| `delta_flow_gpm`, `pit_rate_bbl_per_min`, `spp_psi` | From the fleet status |
| `needs_decision` | True when `requires_assessment` is true and `decision` is null |
| `latest_decision` | The newest decision on that well as `{choice, step, still_holds}`, or null |
| `crew_activity` | The log entries that explain the readings and are still running |

How to fill them:

- Call `get_fleet_status.func()` once and reuse its rows. Don't score the wells again.
- For `latest_decision`, use the row's `decision` if it has one, with `still_holds` true.
  Otherwise use `last_decision(well, step)`, which returns `(decision, continuing)` or None,
  with `still_holds` false.
- For `crew_activity`, call `ops_log(well, as_of, ASSESSMENT_LOOKBACK_MINUTES)` with the
  row's own `as_of`. It returns three lists: keep the second one. Leaving `as_of` out reads
  the end of the hour, not the step on screen.
- Put wells with `needs_decision` true first. Keep the others in their usual order.

Give the tool a docstring that says when to use it, and add it to `build_agent_tools`.

### 2. Tell the agent how to write the note

In `agent/agent/myagent.py`, add this to the end of `WATCHER_SYSTEM_PROMPT`. Change nothing
else in the prompt.

```text
THE SHIFT HANDOVER. When the operator asks for a handover or a note for the next crew, call
get_shift_handover and write the note from its result. Start with "Handover at HH:MM UTC",
using `as_of`. Then write one bullet per well, in the order returned: the state word, the
latest decision, and one thing to watch. Here the one-line-per-well format replaces the
three-sentence limit.
- If `needs_decision` is true, say "No decision yet" and that the next crew must decide.
- If `still_holds` is false, say the decision was made at an earlier step and no longer holds.
- Write decisions in plain words: "shut in", "flow check", "don't shut in".
- If `latest_decision` is null and no decision is needed, don't mention decisions.
- Use `crew_activity` to explain a pit gain or a flow change. Never call a well safe.
- The app keeps only the newest decision per well, so don't call this a full shift history.
```

### 3. Name the tool in the chat

In `frontend_web/src/components/custom/WatcherMessages.tsx`, add this line to
`TOOL_LABELS`, right after `get_fleet_status`. Leave the other lines as they are.

```ts
  get_shift_handover: 'gathered the handover',
```

### 4. Add a test

Create `agent/tests/test_handover.py`:

```python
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
```

## Check it

Run both of these. They should pass, and the second catches mistakes that would leave the
page blank:

```bash
dr task run agent:test
dr task run frontend_web:lint-check
```

Then tell the operator to restart the app so the agent loads the new tool: press Ctrl+C in
the terminal running it, then run `dr run dev` again. After that, try this in the app:

1. Go to a step where a well needs a decision, and ask: *Write the handover for the next
   shift.* That well comes first, marked "No decision yet".
2. Press one of the decision buttons, then ask again. The note now shows that decision.

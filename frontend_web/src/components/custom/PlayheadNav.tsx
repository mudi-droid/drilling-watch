// Copyright 2026 DataRobot, Inc.
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//   http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { useChatContext } from '@/components/block/chat';
import { useFleet } from '@/api/fleet/fleet-context';
import { Button } from '@/components/ui/button';

// The three control sentinels. These strings must match agent/agent/playhead.py
// exactly - if the two halves disagree every press arrives looking like a typed
// question and the playhead correctly refuses to move, with nothing logged.
export const SENTINEL_NEXT = '[[PLAYHEAD:NEXT]]';
export const SENTINEL_BACK = '[[PLAYHEAD:BACK]]';
export const SENTINEL_RESET = '[[PLAYHEAD:RESET]]';

// 720 rows per well, base 24, 40 rows per step -> steps 0..17. The agent derives
// this from the CSV in playhead.py; it is repeated here only for the display.
export const LAST_STEP = 17;

export function PlayheadNav() {
  const { sendMessage, isAgentRunning } = useChatContext();
  const { step } = useFleet();

  // Buttons cannot repaint the panels on their own - the panels are fed by tool
  // results from the event stream. So each one sends an ordinary agent turn
  // carrying its sentinel, and the agent's move node fires for that turn only.
  const send = (sentinel: string) => {
    if (isAgentRunning) {
      return;
    }
    void sendMessage(sentinel);
  };

  const atStart = step !== null && step <= 0;
  const atEnd = step !== null && step >= LAST_STEP;

  return (
    <div className="flex w-full min-w-0 items-center gap-3 border-b border-border px-4 py-2">
      <div className="min-w-0 truncate font-semibold">Drilling Watch</div>

      <div className="ml-auto flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => send(SENTINEL_BACK)}
          disabled={isAgentRunning || atStart}
          aria-label="Back one step"
        >
          Back
        </Button>

        <span className="min-w-[5.5rem] text-center text-sm tabular-nums text-muted-foreground">
          {step === null ? `step -/${LAST_STEP}` : `step ${step}/${LAST_STEP}`}
        </span>

        <Button
          size="sm"
          onClick={() => send(SENTINEL_NEXT)}
          disabled={isAgentRunning || atEnd}
          aria-label="Next step"
        >
          Next
        </Button>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => send(SENTINEL_RESET)}
          disabled={isAgentRunning}
          aria-label="Reset fleet"
        >
          Reset fleet
        </Button>
      </div>
    </div>
  );
}

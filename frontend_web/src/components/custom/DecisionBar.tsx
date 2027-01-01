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

import { useEffect, useRef, useState } from 'react';
import { useFleet } from '@/api/fleet/fleet-context';
import {
  DECIDED,
  URGENCY_CALL,
  decisionMessage,
  earlierDecisionText,
  optionsFor,
  stateLabel,
  waitingWells,
} from '@/api/fleet/decisions';
import { clock } from '@/api/fleet/format';
import type { DecisionChoice, FleetWell, Verdict } from '@/api/fleet/types';
import { useChatContext } from '@/components/block/chat';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

function whoSaysWhat({ company_man_urgency: man, well_control_urgency: control }: Verdict) {
  if (!man || !control) return '';
  if (man === control) {
    return `Well Control and the Company Man both say ${URGENCY_CALL[man]}.`;
  }
  return `Well Control says ${URGENCY_CALL[control]}. The Company Man says ${URGENCY_CALL[man]}.`;
}

function AlsoWaiting({ wells, lead }: { wells: FleetWell[]; lead: string }) {
  const { select } = useFleet();
  if (wells.length === 0) return null;
  return (
    <p>
      {lead}{' '}
      {wells.map(w => (
        <button
          key={w.well}
          type="button"
          onClick={() => select(w.well)}
          className="mr-3 cursor-pointer font-semibold text-blue-700 underline underline-offset-3 dark:text-blue-400"
        >
          {w.well}, {stateLabel(w).toLowerCase()}
        </button>
      ))}
    </p>
  );
}

// The decision waiting for the operator. It sits outside the scrolling chat so it can
// never be scrolled away, and only the agent's own record of a decision clears it.
export function DecisionBar() {
  const { fleet, verdicts, step, selected } = useFleet();
  const { sendMessage, isAgentRunning } = useChatContext();
  const [sent, setSent] = useState<{ well: string; choice: DecisionChoice; step: number } | null>(
    null
  );
  const [failed, setFailed] = useState<{ well: string; step: number | null } | null>(null);

  const waiting = waitingWells(fleet, verdicts);
  const well = waiting.find(w => w.well === selected);
  const others = waiting.filter(w => w !== well);
  const verdict = well && verdicts[well.well];
  const earlier = well && earlierDecisionText(well);

  // When the turn ends, the decision is either in the agent's record or it is not.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !isAgentRunning && sent) {
      const recorded = fleet?.find(w => w.well === sent.well)?.decision;
      if (recorded?.choice !== sent.choice || recorded.step !== sent.step) {
        setFailed({ well: sent.well, step });
      }
      setSent(null);
    }
    wasRunning.current = isAgentRunning;
  }, [isAgentRunning, sent, fleet, step]);

  if (fleet === null || step === null) {
    return null;
  }

  const decide = (choice: DecisionChoice) => {
    if (!well || isAgentRunning) return;
    setFailed(null);
    setSent({ well: well.well, choice, step });
    void sendMessage(decisionMessage(choice, well.well, step));
  };

  if (waiting.length === 0) {
    const decided = fleet.filter(w => w.decision);
    const callRig = decided.some(w => w.decision?.choice !== 'stand_down');
    return (
      <section
        aria-label="Decisions"
        className="shrink-0 border-t border-border bg-sidebar px-6 py-3"
      >
        <p>
          <strong className="font-semibold">Nothing is waiting for you.</strong>
          {decided.map(
            w => ` ${w.well}: ${DECIDED[w.decision!.choice]} at ${clock(w.decision!.as_of)}.`
          )}
          {callRig && ' This app can’t act on the rig, so tell the crew now.'}
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label="Decisions"
      aria-live="polite"
      className={cn('shrink-0 space-y-2.5 border-t border-border px-6 py-3.5', 'bg-red-600/5')}
    >
      {!well && (
        <>
          <h2 className="text-base font-semibold">
            {waiting.length > 1
              ? `${waiting.length} decisions are waiting for you`
              : 'One decision is waiting for you'}
          </h2>
          <AlsoWaiting wells={others} lead="" />
        </>
      )}

      {well && (
        <>
          <div>
            <h2 className="text-base font-semibold">
              Your decision: {verdict?.urgency === 'elevated' ? 'flow check on' : 'shut in'}{' '}
              {well.well}?
            </h2>
            {earlier && <p className="font-semibold">{earlier}</p>}
            <p>
              {verdict
                ? whoSaysWhat(verdict)
                : isAgentRunning
                  ? 'The council is still looking at this well.'
                  : 'The council hasn’t given a verdict on this reading.'}
            </p>
          </div>

          {verdict ? (
            <div className="flex flex-wrap gap-2">
              {optionsFor(verdict.urgency).map(({ choice, label }, i) => (
                <Button
                  key={choice}
                  size="lg"
                  variant={i === 0 ? 'primary' : 'secondary'}
                  disabled={isAgentRunning}
                  onClick={() => decide(choice)}
                  testId={`decide-${choice}`}
                >
                  {sent?.choice === choice && sent.well === well.well ? 'Recording…' : label}
                </Button>
              ))}
            </div>
          ) : (
            !isAgentRunning && (
              <Button
                size="lg"
                variant="primary"
                onClick={() => void sendMessage(`Assess ${well.well}.`)}
              >
                Ask the council
              </Button>
            )
          )}

          {failed?.well === well.well && failed.step === step && (
            <p role="alert" className="font-semibold text-red-700 dark:text-red-400">
              That decision wasn’t recorded. Check the reading and choose again.
            </p>
          )}
          <AlsoWaiting wells={others} lead="Also waiting:" />
        </>
      )}
    </section>
  );
}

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

import { clock, number } from '@/api/fleet/format';
import type { DecisionChoice, FleetWell, Urgency, Verdict } from '@/api/fleet/types';

// The agent's move node records the decision when a turn is exactly this marker. The
// format is matched in agent/agent/move_node.py.
export function decisionMessage(choice: DecisionChoice, well: string, step: number): string {
  return `[[DECISION:${choice}:${well}:${step}]]`;
}

// What a decision is called once it has been made.
export const DECIDED: Record<DecisionChoice, string> = {
  shut_in: 'shut-in approved',
  flow_check: 'flow check',
  stand_down: 'no action',
};

const YOU_CHOSE: Record<DecisionChoice, string> = {
  shut_in: 'You approved a shut-in',
  flow_check: 'You asked for a flow check',
  stand_down: 'You chose no action',
};

// Reminds the operator what they chose last time, and what has changed since. The agent's
// code decides whether the readings got worse; this only puts it into words.
export function earlierDecisionText(well: FleetWell): string | undefined {
  const earlier = well.earlier_decision;
  if (!earlier) {
    return undefined;
  }
  const chose = `${YOU_CHOSE[earlier.choice]} at ${clock(earlier.as_of)}`;
  if (earlier.trend === 'new_event') {
    return `${chose}, for an earlier event.`;
  }
  if (earlier.trend === null) {
    return `${chose}.`;
  }
  if (earlier.trend === 'steady') {
    return `${chose}. Readings are about the same since.`;
  }
  const change = { worse: 'worsened', better: 'eased', mixed: 'changed' }[earlier.trend];
  const gap = `flow gap ${number(Math.abs(earlier.delta_flow_gpm))} to ${number(Math.abs(well.delta_flow_gpm))} gpm`;
  const pressure = `standpipe ${number(earlier.spp_psi)} to ${number(well.spp_psi)} psi`;
  return `${chose}. Readings have ${change} since: ${gap}, ${pressure}.`;
}

// What the chat shows in place of the marker.
export function readableDecision(text: string): string | undefined {
  const match = /^\[\[DECISION:([a-z_]+):([A-Z0-9-]+):\d+\]\]$/.exec(text.trim());
  const label = match && DECIDED[match[1] as DecisionChoice];
  return label ? `${match[2]}: ${label}` : undefined;
}

export const URGENCY_CALL: Record<Urgency, string> = {
  immediate: 'shut in',
  elevated: 'flow check first',
  routine: 'no action',
};

export interface DecisionOption {
  choice: DecisionChoice;
  label: string;
}

// The council's call is always the first button.
export function optionsFor(urgency: Urgency): DecisionOption[] {
  return urgency === 'elevated'
    ? [
        { choice: 'flow_check', label: 'Approve flow check' },
        { choice: 'shut_in', label: 'Shut in now' },
        { choice: 'stand_down', label: 'No action' },
      ]
    : [
        { choice: 'shut_in', label: 'Approve shut-in' },
        { choice: 'flow_check', label: 'Flow check first' },
        { choice: 'stand_down', label: 'Don’t shut in' },
      ];
}

// Wells the operator still has to decide on, most urgent first. The CODE says which
// wells need it; a council that came back routine takes its well off the list.
export function waitingWells(
  fleet: FleetWell[] | null,
  verdicts: Record<string, Verdict> = {}
): FleetWell[] {
  return (fleet ?? [])
    .filter(w => w.requires_assessment && !w.decision && verdicts[w.well]?.urgency !== 'routine')
    .sort((a, b) => Math.abs(b.delta_flow_gpm) - Math.abs(a.delta_flow_gpm));
}

export function mostUrgent(fleet: FleetWell[]): FleetWell | undefined {
  return waitingWells(fleet)[0];
}

// The state in words an operator uses. "watch" beside a high probability is an incident
// the readings have not caught up with yet, so it is named for what is coming.
export function stateLabel(well: FleetWell): string {
  if (well.state === 'watch' && well.incident) {
    return well.incident === 'kick' ? 'Kick forming' : 'Losses forming';
  }
  return well.state.charAt(0).toUpperCase() + well.state.slice(1);
}

export function statusLabel(well: FleetWell, waiting: boolean): string {
  const state = stateLabel(well);
  if (well.decision) {
    return `${state}, ${DECIDED[well.decision.choice]}`;
  }
  return waiting ? `${state}, needs you` : state;
}

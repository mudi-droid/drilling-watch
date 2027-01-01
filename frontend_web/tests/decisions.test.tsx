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

import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decisionMessage,
  earlierDecisionText,
  mostUrgent,
  optionsFor,
  readableDecision,
  statusLabel,
  waitingWells,
} from '@/api/fleet/decisions';
import type { EarlierDecision, FleetWell, StandingDecision, Verdict } from '@/api/fleet/types';
import type { ChatStateEvent } from '@/components/block/chat/types';
import { DecisionBar } from '@/components/custom/DecisionBar';
import { toChatItems } from '@/components/custom/WatcherMessages';

const well = (name: string, over: Partial<FleetWell> = {}): FleetWell =>
  ({
    well: name,
    state: 'quiet',
    incident: null,
    well_event: false,
    requires_assessment: false,
    delta_flow_gpm: 0,
    decision: null,
    step: 11,
    ...over,
  }) as FleetWell;

const event = (name: string, flow: number, over: Partial<FleetWell> = {}) =>
  well(name, {
    state: 'kick',
    incident: 'kick',
    well_event: true,
    requires_assessment: true,
    delta_flow_gpm: flow,
    ...over,
  });

const verdict = (over: Partial<Verdict> = {}): Verdict =>
  ({
    well: 'GUY-004',
    urgency: 'immediate',
    company_man_urgency: 'elevated',
    well_control_urgency: 'immediate',
    step: 11,
    actions: [],
    ...over,
  }) as Verdict;

const decided = (choice: StandingDecision['choice'], step = 11): StandingDecision => ({
  choice,
  step,
  as_of: '2026-03-01T00:38:40Z',
});

// What the two hooks return; each test sets it before rendering.
const fleetState = { fleet: [] as FleetWell[] | null, verdicts: {}, step: 11, selected: 'GUY-004' };
const chatState = { isAgentRunning: false, sendMessage: vi.fn() };
const select = vi.fn();
vi.mock('@/api/fleet/fleet-context', () => ({ useFleet: () => ({ ...fleetState, select }) }));
vi.mock('@/components/block/chat', async original => ({
  ...(await original<object>()),
  useChatContext: () => ({ ...chatState }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  chatState.isAgentRunning = false;
  Object.assign(fleetState, {
    fleet: [event('GUY-001', 34), well('GUY-002'), event('GUY-004', 64)],
    verdicts: { 'GUY-004': verdict() },
    step: 11,
    selected: 'GUY-004',
  });
});

describe('which wells wait for the operator', () => {
  it('puts the largest flow imbalance first, gain or loss', () => {
    const fleet = [event('GUY-001', 34), event('GUY-002', -80), well('GUY-003')];
    expect(waitingWells(fleet).map(w => w.well)).toEqual(['GUY-002', 'GUY-001']);
    expect(mostUrgent(fleet)?.well).toBe('GUY-002');
  });

  it('drops a well once decided, or when the council says routine', () => {
    const fleet = [
      event('GUY-001', 34, { decision: decided('flow_check') }),
      event('GUY-004', 64),
    ];
    expect(waitingWells(fleet, { 'GUY-004': verdict({ urgency: 'routine' }) })).toEqual([]);
  });

  it('never calls a flow check approved', () => {
    const flowCheck = event('GUY-001', 34, { state: 'watch', decision: decided('flow_check') });
    expect(statusLabel(flowCheck, false)).toBe('Kick forming, flow check');
  });
});

describe('the decision message', () => {
  it('is what agent/agent/move_node.py matches, and reads as words in the chat', () => {
    const text = decisionMessage('shut_in', 'GUY-004', 11);
    expect(text).toBe('[[DECISION:shut_in:GUY-004:11]]');
    expect(readableDecision(text)).toBe('GUY-004: shut-in approved');
    expect(readableDecision('please [[DECISION:shut_in:GUY-004:11]]')).toBeUndefined();
  });

  it('offers the council’s own call first', () => {
    expect(optionsFor('immediate')[0].choice).toBe('shut_in');
    expect(optionsFor('elevated')[0].choice).toBe('flow_check');
  });
});

describe('the reminder of an earlier decision', () => {
  const again = (choice: StandingDecision['choice'], trend: EarlierDecision['trend']) =>
    event('GUY-003', 70.6, {
      spp_psi: 2689.9,
      earlier_decision: {
        choice,
        trend,
        step: 3,
        as_of: '2026-03-01T00:12:00Z',
        delta_flow_gpm: 4,
        spp_psi: 3027,
      },
    });

  it.each([
    [
      again('flow_check', 'worse'),
      'You asked for a flow check at 00:12. Readings have worsened since: flow gap 4 to 71 gpm, standpipe 3,027 to 2,690 psi.',
    ],
    [
      again('stand_down', 'steady'),
      'You chose no action at 00:12. Readings are about the same since.',
    ],
    [again('shut_in', 'new_event'), 'You approved a shut-in at 00:12, for an earlier event.'],
    [again('flow_check', null), 'You asked for a flow check at 00:12.'],
  ])('puts it into words', (w, text) => {
    expect(earlierDecisionText(w)).toBe(text);
  });

  it('shows above the buttons, and only when there is one', () => {
    const { rerender } = render(<DecisionBar />);
    expect(screen.queryByText(/^You /)).toBeNull();
    Object.assign(fleetState, {
      fleet: [again('flow_check', 'worse')],
      verdicts: { 'GUY-003': verdict({ well: 'GUY-003' }) },
      selected: 'GUY-003',
    });
    rerender(<DecisionBar />);
    expect(screen.getByText(/^You asked for a flow check at 00:12/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve shut-in' })).toBeEnabled();
  });
});

describe('DecisionBar', () => {
  it('sends the decision for the well and step on screen', () => {
    render(<DecisionBar />);
    expect(screen.getByText(/The Company Man says flow check first/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve shut-in' }));
    expect(chatState.sendMessage).toHaveBeenCalledWith('[[DECISION:shut_in:GUY-004:11]]');
  });

  it('cannot be used while the agent is running', () => {
    chatState.isAgentRunning = true;
    render(<DecisionBar />);
    expect(screen.getByRole('button', { name: 'Approve shut-in' })).toBeDisabled();
  });

  it('offers the council, not an approval, when there is no verdict', () => {
    fleetState.verdicts = {};
    render(<DecisionBar />);
    expect(screen.queryByRole('button', { name: 'Approve shut-in' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ask the council' })).toBeEnabled();
  });

  const pressAndFinish = (after: () => void) => {
    const { rerender } = render(<DecisionBar />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve shut-in' }));
    chatState.isAgentRunning = true;
    rerender(<DecisionBar />);
    act(after);
    chatState.isAgentRunning = false;
    rerender(<DecisionBar />);
  };

  it('says so when the agent did not record the decision', () => {
    pressAndFinish(() => {});
    expect(screen.getByRole('alert')).toHaveTextContent('wasn’t recorded');
  });

  it('moves on only once the agent’s record shows the decision', () => {
    pressAndFinish(() => {
      fleetState.fleet = [
        event('GUY-001', 34),
        event('GUY-004', 64, { decision: decided('shut_in') }),
      ];
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('One decision is waiting for you')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve shut-in' })).toBeNull();
  });
});

describe('toChatItems', () => {
  const tool = (id: string, toolName: string, result: string) =>
    ({
      type: 'message',
      value: {
        id,
        role: 'assistant',
        content: {
          format: 2,
          parts: [{ type: 'tool-invocation', toolInvocation: { toolName, result, args: {} } }],
        },
      },
    }) as unknown as ChatStateEvent;

  it('shows a verdict as a card and groups the other tool calls', () => {
    const items = toChatItems([
      tool('1', 'get_fleet_status', '{}'),
      { type: 'step', value: { id: 's' } } as unknown as ChatStateEvent,
      tool('2', 'get_ops_log', '{}'),
      tool('3', 'assess_incident', JSON.stringify({ verdict: verdict() })),
      tool('4', 'assess_incident', 'the council failed'),
    ]);
    expect(items.map(i => i.kind)).toEqual(['tools', 'verdict', 'tools']);
  });
});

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

import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { FleetProvider, useFleet } from '@/api/fleet/fleet-context';
import type { FleetStatusResult, FleetWell } from '@/api/fleet/types';

const row = (over: Partial<FleetWell>) =>
  ({
    well: 'GUY-004',
    step: 11,
    as_of: '2026-03-01T00:38:40Z',
    requires_assessment: true,
    decision: null,
    ...over,
  }) as FleetWell;

it('keeps the screen and the decision when a question names another time', () => {
  const { result } = renderHook(() => useFleet(), { wrapper: FleetProvider });
  const answer = (name: string, content: FleetStatusResult | object) =>
    act(() => {
      const send = result.current.subscriber as unknown as Record<string, (e: object) => void>;
      send.onRunStartedEvent({});
      send.onToolCallStartEvent({ event: { toolCallId: name, toolCallName: name } });
      send.onToolCallResultEvent({
        event: { toolCallId: name, content: JSON.stringify(content) },
      });
      send.onRunFinishedEvent({});
    });
  const decision = { choice: 'shut_in', step: 11, as_of: '2026-03-01T00:38:40Z' } as const;
  answer('get_fleet_status', { fleet: [row({ decision })], on_screen: true });

  answer('get_fleet_status', {
    fleet: [row({ as_of: '2026-03-01T00:31:00Z' })],
    on_screen: false,
  });
  expect(result.current.fleet?.[0].decision).toEqual(decision);
  expect(result.current.asOf).toBe('2026-03-01T00:38:40Z');
  expect(result.current.stale).toBe(false);

  answer('get_shift_handover', { step: 11, wells: [{ well: 'GUY-004' }] });
  expect(result.current.fleet?.[0].decision).toEqual(decision);
});

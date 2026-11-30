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

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import type { AgentSubscriber } from '@/components/block/chat/types';
import type {
  AssessIncidentResult,
  FleetStatusResult,
  FleetWell,
  OpsLogEntry,
  OpsLogResult,
  ScopedOpsLogEntry,
  Verdict,
} from '@/api/fleet/types';

const FLEET_TOOL_NAME = 'get_fleet_status';
const COUNCIL_TOOL_NAME = 'assess_incident';
const OPS_LOG_TOOL_NAME = 'get_ops_log';
const RESET_TOOL_NAME = 'reset_fleet';

interface FleetContextValue {
  // Newest get_fleet_status result, or null before any call.
  fleet: FleetWell[] | null;
  // The fleet as it was one step ago, for highlighting cells that changed.
  previousFleet: FleetWell[] | null;
  // The step every panel on screen is scoped to. null before the first read.
  step: number | null;
  // The as_of the fleet was scored at.
  asOf: string | null;
  // True when the last agent turn answered without a fresh get_fleet_status.
  stale: boolean;
  // Verdicts for THIS step only, keyed by well. A verdict from another frame is
  // not a verdict for this one.
  verdicts: Record<string, Verdict>;
  // Operations-log entries read at THIS step, newest first.
  opsLog: ScopedOpsLogEntry[];
  // Subscriber to hand to <ChatProvider subscriber=...> so the panels can read
  // tool results out of the chat event stream.
  subscriber: AgentSubscriber;
}

const FleetContext = createContext<FleetContextValue | null>(null);

function parseResult<T>(content: unknown): T | null {
  // ToolCallResultEvent.content arrives as a string; parse defensively.
  try {
    if (typeof content === 'string') {
      return JSON.parse(content) as T;
    }
    if (content && typeof content === 'object') {
      return content as T;
    }
  } catch {
    return null;
  }
  return null;
}

// An entry is history rather than a live explanation when the agent put it in
// stale_explanatory: the operation finished before the frame on screen.
function scopeEntries(
  result: OpsLogResult,
  step: number
): ScopedOpsLogEntry[] {
  const key = (entry: OpsLogEntry) =>
    `${entry.timestamp}|${entry.well ?? ''}|${entry.event_type}`;
  const explanatory = new Set((result.explanatory ?? []).map(key));
  const finished = new Set((result.stale_explanatory ?? []).map(key));
  const all = result.entries ?? [];
  return all.map(entry => ({
    ...entry,
    step,
    explanatory: explanatory.has(key(entry)),
    finished: finished.has(key(entry)),
  }));
}

export function FleetProvider({ children }: PropsWithChildren) {
  const [fleet, setFleet] = useState<FleetWell[] | null>(null);
  const [previousFleet, setPreviousFleet] = useState<FleetWell[] | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});
  const [opsLog, setOpsLog] = useState<ScopedOpsLogEntry[]>([]);

  // Map toolCallId -> toolName, populated on start, consumed on result.
  const toolNamesById = useRef<Record<string, string>>({});
  // Did the current run call get_fleet_status? Reset on run start.
  const sawFleetThisRun = useRef(false);
  // The authoritative step. Held in a ref as well as state because results
  // arrive inside the same tick and must be scoped against the CURRENT value,
  // not the value React has re-rendered with.
  const stepRef = useRef<number | null>(null);
  const fleetRef = useRef<FleetWell[] | null>(null);

  const handleFleet = useCallback((parsed: FleetStatusResult) => {
    if (!parsed.fleet || parsed.fleet.length === 0) {
      return;
    }
    const next = parsed.fleet;
    const nextStep = next[0]?.step ?? 0;
    // Moving to a different frame invalidates every panel scoped to the old one.
    // Holding them would leave a verdict under a table that no longer shows the
    // incident, which reads as a live emergency on the wrong well.
    if (stepRef.current !== null && nextStep !== stepRef.current) {
      setPreviousFleet(fleetRef.current);
      setVerdicts({});
      setOpsLog([]);
    }
    sawFleetThisRun.current = true;
    stepRef.current = nextStep;
    fleetRef.current = next;
    setStep(nextStep);
    setFleet(next);
    setAsOf(next[0]?.as_of ?? null);
    setStale(false);
  }, []);

  const subscriber = useMemo<AgentSubscriber>(
    () => ({
      onRunStartedEvent() {
        sawFleetThisRun.current = false;
      },
      onStepStartedEvent() {
        sawFleetThisRun.current = false;
      },
      onToolCallStartEvent({ event }) {
        const anyEvent = event as { toolCallId?: string; toolCallName?: string };
        if (anyEvent.toolCallId && anyEvent.toolCallName) {
          toolNamesById.current[anyEvent.toolCallId] = anyEvent.toolCallName;
        }
      },
      onToolCallResultEvent({ event }) {
        const anyEvent = event as { toolCallId?: string; content?: unknown };
        const name = toolNamesById.current[anyEvent.toolCallId ?? ''];
        if (!name) {
          return;
        }

        if (name === FLEET_TOOL_NAME) {
          const parsed = parseResult<FleetStatusResult>(anyEvent.content);
          if (parsed) {
            handleFleet(parsed);
          }
          return;
        }

        if (name === COUNCIL_TOOL_NAME) {
          const parsed = parseResult<AssessIncidentResult>(anyEvent.content);
          const verdict = parsed?.verdict;
          if (!verdict) {
            return;
          }
          // DISCARD a verdict computed for a frame we are not looking at. The
          // agent stamps every verdict with its step precisely so we can.
          if (stepRef.current === null || verdict.step !== stepRef.current) {
            return;
          }
          const well =
            verdict.well ??
            fleetRef.current?.find(w => w.requires_assessment)?.well;
          if (!well) {
            return;
          }
          setVerdicts(current => ({ ...current, [well]: { ...verdict, well } }));
          return;
        }

        if (name === OPS_LOG_TOOL_NAME) {
          const parsed = parseResult<OpsLogResult>(anyEvent.content);
          if (!parsed || stepRef.current === null) {
            return;
          }
          const scoped = scopeEntries(parsed, stepRef.current);
          if (scoped.length === 0) {
            return;
          }
          setOpsLog(current => {
            // Keep this step only, de-duplicate, newest first.
            const seen = new Set<string>();
            return [...scoped, ...current]
              .filter(entry => entry.step === stepRef.current)
              .filter(entry => {
                const k = `${entry.timestamp}|${entry.well ?? ''}|${entry.event_type}`;
                if (seen.has(k)) return false;
                seen.add(k);
                return true;
              })
              .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
          });
          return;
        }

        if (name === RESET_TOOL_NAME) {
          setVerdicts({});
          setOpsLog([]);
          setPreviousFleet(null);
        }
      },
      onRunFinishedEvent() {
        // A turn that answered without calling get_fleet_status leaves the frame
        // where it was. HOLD the panels and mark them stale - never blank them,
        // or a typed follow-up wipes the screen the operator is reading.
        if (!sawFleetThisRun.current && fleetRef.current) {
          setStale(true);
        }
      },
    }),
    [handleFleet]
  );

  const value = useMemo<FleetContextValue>(
    () => ({ fleet, previousFleet, step, asOf, stale, verdicts, opsLog, subscriber }),
    [fleet, previousFleet, step, asOf, stale, verdicts, opsLog, subscriber]
  );

  return <FleetContext.Provider value={value}>{children}</FleetContext.Provider>;
}

export function useFleet(): FleetContextValue {
  const ctx = useContext(FleetContext);
  if (!ctx) {
    throw new Error('useFleet must be used within a FleetProvider');
  }
  return ctx;
}

// Standalone subscriber factory for the rare case a caller needs it without the
// provider (kept for symmetry; the provider is the normal path).
export function useFleetSubscriber(): AgentSubscriber {
  return useFleet().subscriber;
}

export const _test = { parseResult, scopeEntries };

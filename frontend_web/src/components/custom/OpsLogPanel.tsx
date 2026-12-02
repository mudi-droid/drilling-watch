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

import { useFleet } from '@/api/fleet/fleet-context';
import { cn } from '@/lib/utils';

// The two entry types that can account for a reading. Everything else in the
// log is context and must not read as an explanation.
const EXPLANATORY_TYPES = new Set(['pump_rate_change', 'mud_transfer']);

function entryText(entry: Record<string, unknown>): string {
  const detail = entry.detail ?? entry.description;
  if (typeof detail === 'string' && detail.length > 0) {
    return detail;
  }
  const volume = entry.volume_bbl;
  if (typeof volume === 'number') {
    return `${volume} bbl`;
  }
  return '';
}

function clockOf(timestamp: string): string {
  // Show the time of day; the date never changes inside the replayed hour.
  const match = /T(\d{2}:\d{2})/.exec(timestamp);
  return match ? match[1] : timestamp;
}

export function OpsLogPanel() {
  const { opsLog, step } = useFleet();

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
      <div className="shrink-0 px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Operations log
      </div>
      <div className="min-h-0 w-full min-w-0 flex-1 overflow-y-auto px-3 pb-2">
        {opsLog.length === 0 ? (
          <div className="py-2 text-sm text-muted-foreground">
            {step === null
              ? 'Nothing read yet.'
              : 'No log entries read for this frame yet.'}
          </div>
        ) : (
          <ul className="space-y-1">
            {opsLog.map(entry => {
              const couldExplain =
                EXPLANATORY_TYPES.has(entry.event_type) && entry.explanatory && !entry.finished;
              return (
                <li
                  key={`${entry.timestamp}-${entry.well ?? ''}-${entry.event_type}`}
                  className={cn(
                    'rounded px-2 py-1 text-sm',
                    // A FINISHED entry reads as history, not as a live cause.
                    couldExplain
                      ? 'border-l-2 border-cyan-500 bg-cyan-50/60 dark:bg-cyan-500/10'
                      : 'border-l-2 border-transparent'
                  )}
                >
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {clockOf(entry.timestamp)}
                    </span>
                    <span className="shrink-0 font-medium">{entry.well ?? ''}</span>
                    <span className="min-w-0 truncate">{entry.event_type}</span>
                    {entry.finished && (
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground italic">
                        finished
                      </span>
                    )}
                  </div>
                  {entryText(entry) && (
                    <div className="pl-[3.6rem] text-muted-foreground">{entryText(entry)}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

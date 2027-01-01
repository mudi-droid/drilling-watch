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
import { statusLabel, waitingWells } from '@/api/fleet/decisions';
import { WELL_POSITIONS } from '@/api/fleet/wells';
import { cn } from '@/lib/utils';

export function WellTabs() {
  const { fleet, verdicts, selected, select } = useFleet();
  const waiting = new Set(waitingWells(fleet, verdicts).map(w => w.well));

  return (
    <div
      role="tablist"
      aria-label="Wells"
      className="grid shrink-0 grid-cols-2 sm:grid-cols-4 border-b border-border"
    >
      {WELL_POSITIONS.map(({ well }) => {
        const scored = fleet?.find(w => w.well === well);
        const active = well === selected;
        return (
          <button
            key={well}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => select(well)}
            className={cn(
              'min-w-0 cursor-pointer border-r border-b-[3px] border-r-border px-4 pt-2 pb-1.5 text-left last:border-r-0',
              'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
              active ? 'border-b-foreground' : 'border-b-transparent bg-sidebar hover:bg-card'
            )}
          >
            <span className="block text-base font-semibold">{well}</span>
            <span
              className={cn(
                'block truncate text-sm',
                scored?.well_event
                  ? 'font-semibold text-red-700 dark:text-red-400'
                  : 'text-muted-foreground'
              )}
            >
              {scored ? statusLabel(scored, waiting.has(well)) : 'Not read yet'}
            </span>
          </button>
        );
      })}
    </div>
  );
}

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
import { WELL_POSITIONS } from '@/api/fleet/wells';
import type { FleetWell } from '@/api/fleet/types';
import { cn } from '@/lib/utils';

// Semantic colour for the STATE WORD, paired light/dark so nothing goes
// pink-on-pink in the light theme. Never colour by pit rate or probability.
const STATE_CLASS: Record<string, string> = {
  kick: 'text-red-700 dark:text-red-400 font-semibold',
  'lost circulation': 'text-orange-700 dark:text-orange-400 font-semibold',
  watch: 'text-yellow-700 dark:text-yellow-400 font-medium',
  quiet: 'text-emerald-700 dark:text-emerald-400',
  'rate change': 'text-blue-700 dark:text-blue-400',
  'mud transfer': 'text-cyan-700 dark:text-cyan-400',
};

function signed(value: number, digits: number): string {
  const fixed = value.toFixed(digits);
  return value > 0 ? `+${fixed}` : fixed;
}

// HIGHLIGHT WHAT CHANGED since the last step, or the table becomes wallpaper.
// Watching delta flow climb and SPP fall while the probability follows is the
// whole demonstration.
function changedClass(changed: boolean): string {
  return changed ? 'bg-amber-100/70 dark:bg-amber-500/15 rounded-sm' : '';
}

interface CellProps {
  value: string;
  changed: boolean;
  className?: string;
}

function NumCell({ value, changed, className }: CellProps) {
  return (
    <td className="px-2 py-1 text-right">
      <span className={cn('inline-block px-1 tabular-nums', changedClass(changed), className)}>
        {value}
      </span>
    </td>
  );
}

export function FleetTable() {
  const { fleet, previousFleet, stale } = useFleet();

  const byWell = new Map<string, FleetWell>();
  for (const w of fleet ?? []) byWell.set(w.well, w);
  const prevByWell = new Map<string, FleetWell>();
  for (const w of previousFleet ?? []) prevByWell.set(w.well, w);

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
      <div className="shrink-0 px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Fleet telemetry{stale ? ' (stale)' : ''}
      </div>
      <div className="min-h-0 w-full min-w-0 flex-1 overflow-auto">
        <table className="w-full min-w-0 text-sm">
          <thead className="sticky top-0 bg-background">
            <tr className="text-xs text-muted-foreground">
              <th className="px-2 py-1 text-left font-medium">well</th>
              <th className="px-2 py-1 text-right font-medium">d-flow</th>
              <th className="px-2 py-1 text-right font-medium">pit/min</th>
              <th className="px-2 py-1 text-right font-medium">SPP</th>
              <th className="px-2 py-1 text-right font-medium">gas</th>
              <th className="px-2 py-1 text-right font-medium">P</th>
              <th className="px-2 py-1 text-left font-medium">state</th>
            </tr>
          </thead>
          <tbody>
            {/* FIXED row order so rows never jump between steps. */}
            {WELL_POSITIONS.map(pos => {
              const w = byWell.get(pos.well);
              const p = prevByWell.get(pos.well);
              if (!w) {
                return (
                  <tr key={pos.well} className="border-t border-border/60">
                    <td className="px-2 py-1 font-medium">{pos.well}</td>
                    <td className="px-2 py-1 text-muted-foreground" colSpan={6}>
                      not scored
                    </td>
                  </tr>
                );
              }
              return (
                <tr key={pos.well} className="border-t border-border/60">
                  <td className="px-2 py-1 font-medium whitespace-nowrap">
                    {w.well}
                    {w.requires_assessment && (
                      <span
                        className="ml-1 text-red-600 dark:text-red-400"
                        title="needs a council verdict"
                      >
                        &#9679;
                      </span>
                    )}
                    {w.acknowledged && (
                      <span className="ml-1 text-sky-600 dark:text-sky-400" title="acknowledged">
                        &#10003;
                      </span>
                    )}
                  </td>
                  <NumCell
                    value={signed(w.delta_flow_gpm, 1)}
                    changed={!!p && p.delta_flow_gpm !== w.delta_flow_gpm}
                  />
                  <NumCell
                    value={signed(w.pit_rate_bbl_per_min, 2)}
                    changed={!!p && p.pit_rate_bbl_per_min !== w.pit_rate_bbl_per_min}
                  />
                  <NumCell
                    value={w.spp_psi.toFixed(0)}
                    changed={!!p && p.spp_psi !== w.spp_psi}
                  />
                  <NumCell
                    value={w.gas_units.toFixed(1)}
                    changed={!!p && p.gas_units !== w.gas_units}
                  />
                  <NumCell
                    value={w.probability.toFixed(3)}
                    changed={!!p && p.probability !== w.probability}
                  />
                  <td className="px-2 py-1 whitespace-nowrap">
                    <span className={cn(STATE_CLASS[w.state] ?? 'text-foreground')}>{w.state}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

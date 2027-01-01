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
import { MAP_LABEL, WELL_POSITIONS, type WellPosition } from '@/api/fleet/wells';
import { useSize } from '@/components/custom/use-size';
import { Button } from '@/components/ui/button';

const KM_PER_DEGREE = 111.32;
const GRID_KM = 5;
const MARGIN = 56;
const LABEL_ROOM = 190;

const middleLatitude =
  WELL_POSITIONS.reduce((sum, w) => sum + w.latitude, 0) / WELL_POSITIONS.length;
const west = Math.min(...WELL_POSITIONS.map(w => w.longitude));
const south = Math.min(...WELL_POSITIONS.map(w => w.latitude));

// Kilometers east and north of the block's south-west corner. Flat-earth is fine at 30 km.
const PLACED = WELL_POSITIONS.map((w: WellPosition) => ({
  well: w.well,
  east: (w.longitude - west) * KM_PER_DEGREE * Math.cos((middleLatitude * Math.PI) / 180),
  north: (w.latitude - south) * KM_PER_DEGREE,
}));
const spanEast = Math.max(...PLACED.map(p => p.east));
const spanNorth = Math.max(...PLACED.map(p => p.north));

export function WellMap({ onOpenChart }: { onOpenChart: () => void }) {
  const { fleet, verdicts, selected, select } = useFleet();
  const { ref, width, height } = useSize<HTMLDivElement>();
  const waiting = new Set(waitingWells(fleet, verdicts).map(w => w.well));

  const scale = Math.max(
    1,
    Math.min((width - 2 * MARGIN - 40) / spanEast, (height - 2 * MARGIN) / spanNorth)
  );
  const x = (east: number) => (width - spanEast * scale) / 2 - 16 + east * scale;
  const y = (north: number) => (height + spanNorth * scale) / 2 - north * scale;
  const from = PLACED.find(p => p.well === selected)!;

  const grid = GRID_KM * scale;
  const columns = Array.from(
    { length: Math.ceil(width / grid) + 1 },
    (_, i) => (x(0) % grid) + i * grid
  );
  const rows = Array.from(
    { length: Math.ceil(height / grid) + 1 },
    (_, i) => (y(0) % grid) + i * grid
  );

  return (
    <div
      ref={ref}
      className="relative h-full min-h-0 w-full min-w-0 overflow-hidden bg-slate-400/15"
    >
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="group"
          aria-label="Well locations"
          className="block text-[13px]"
        >
          {columns.map(c => (
            <line key={`c${c}`} x1={c} x2={c} y1={0} y2={height} className="stroke-border/60" />
          ))}
          {rows.map(r => (
            <line key={`r${r}`} x1={0} x2={width} y1={r} y2={r} className="stroke-border/60" />
          ))}

          {/* Distances from the selected well. */}
          {PLACED.filter(p => p.well !== selected).map(p => {
            const km = Math.round(Math.hypot(p.east - from.east, p.north - from.north));
            return (
              <g key={p.well}>
                <line
                  x1={x(from.east)}
                  y1={y(from.north)}
                  x2={x(p.east)}
                  y2={y(p.north)}
                  strokeDasharray="3 4"
                  className="stroke-muted-foreground"
                />
                <text
                  x={(x(from.east) + x(p.east)) / 2}
                  y={(y(from.north) + y(p.north)) / 2 + 4}
                  textAnchor="middle"
                  strokeWidth={8}
                  paintOrder="stroke"
                  className="fill-muted-foreground stroke-background"
                >
                  {km} km
                </text>
              </g>
            );
          })}

          {PLACED.map(p => {
            const scored = fleet?.find(w => w.well === p.well);
            const event = scored?.well_event ?? false;
            const status = scored ? statusLabel(scored, waiting.has(p.well)) : 'Not read yet';
            const cx = x(p.east);
            const cy = y(p.north);
            const toLeft = cx + LABEL_ROOM > width;
            const labelX = cx + (toLeft ? -20 : 20);
            const anchor = toLeft ? 'end' : 'start';
            return (
              <g
                key={p.well}
                role="button"
                tabIndex={0}
                aria-pressed={p.well === selected}
                aria-label={`${p.well}, ${status}`}
                className="cursor-pointer outline-none focus-visible:[&>circle:first-child]:stroke-ring"
                onClick={() => select(p.well)}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    select(p.well);
                  }
                }}
              >
                <circle cx={cx} cy={cy} r={24} strokeWidth={2} className="fill-transparent" />
                {p.well === selected && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={15}
                    strokeWidth={2.5}
                    className="fill-none stroke-foreground"
                  />
                )}
                {/* Shape as well as color, so it reads without color. */}
                {event ? (
                  <rect
                    x={cx - 8}
                    y={cy - 8}
                    width={16}
                    height={16}
                    transform={`rotate(45 ${cx} ${cy})`}
                    className="fill-red-700 dark:fill-red-400"
                  />
                ) : (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={7}
                    strokeWidth={3}
                    className="fill-background stroke-muted-foreground"
                  />
                )}
                <text
                  x={labelX}
                  y={cy - 3}
                  textAnchor={anchor}
                  strokeWidth={4}
                  paintOrder="stroke"
                  className="fill-foreground stroke-background text-sm font-semibold"
                >
                  {p.well}
                </text>
                <text
                  x={labelX}
                  y={cy + 14}
                  textAnchor={anchor}
                  strokeWidth={4}
                  paintOrder="stroke"
                  className={
                    event
                      ? 'fill-red-700 stroke-background font-semibold dark:fill-red-400'
                      : 'fill-muted-foreground stroke-background'
                  }
                >
                  {status}
                </text>
              </g>
            );
          })}

          <text x={width - 20} y={height - 24} textAnchor="end" className="fill-foreground">
            {GRID_KM} km
          </text>
          <path
            d={`M${width - 20 - grid} ${height - 16}v8m0 -4h${grid}m0 -4v8`}
            className="fill-none stroke-foreground"
          />
          <path
            d={`M${width - 24} 40V16m-5 8l5 -8l5 8`}
            strokeWidth={1.6}
            className="fill-none stroke-foreground"
          />
          <text x={width - 24} y={56} textAnchor="middle" className="fill-foreground">
            N
          </text>
        </svg>
      )}
      <div className="absolute top-4 left-5 flex items-center gap-3">
        <Button variant="secondary" size="sm" onClick={onOpenChart}>
          Open {selected} chart
        </Button>
        <span className="text-sm text-muted-foreground">{MAP_LABEL}</span>
      </div>
    </div>
  );
}

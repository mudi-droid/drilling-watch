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

import { useState } from 'react';
import { useFleet } from '@/api/fleet/fleet-context';
import { clock, number, signed } from '@/api/fleet/format';
import { useReadings, type Reading, type WellReadings } from '@/api/fleet/use-readings';
import { SPP_BASELINE_PSI } from '@/api/fleet/wells';
import { useSize } from '@/components/custom/use-size';

const TOP = 64; // track names and scales
const FOOT = 44; // the reading bar
const AXIS = 52; // clock labels
const LINE = 16;
const MIN_WIDTH = 700;
const MIN_HEIGHT = 420;
// Fixed scales, so a step forward never rescales a track and hides a change. Pit volume
// differs by well, so it gets a fixed span around where the well is.
const PIT_SPAN_BBL = 42;

interface Track {
  name: string;
  unit: string;
  low: number;
  high: number;
  value: (r: Reading) => number;
  shown: (r: Reading) => string;
}

const flowOutMinusIn = (r: Reading) => r.flow_out_gpm - r.flow_in_gpm;

function tracksFor(readings: Reading[]): Track[] {
  const pit = readings.map(r => r.pit_volume_bbl);
  const middle = (Math.min(...pit) + Math.max(...pit)) / 2;
  return [
    {
      name: 'Flow in and out',
      unit: 'gpm',
      low: 360,
      high: 640,
      value: r => r.flow_in_gpm,
      shown: r => `${signed(flowOutMinusIn(r))} gpm`,
    },
    {
      name: 'Standpipe',
      unit: 'psi',
      low: 2600,
      high: 3950,
      value: r => r.spp_psi,
      shown: r => `${number(r.spp_psi)} psi`,
    },
    {
      name: 'Pit volume',
      unit: 'bbl',
      low: Math.round(middle - PIT_SPAN_BBL / 2),
      high: Math.round(middle + PIT_SPAN_BBL / 2),
      value: r => r.pit_volume_bbl,
      shown: r => `${number(r.pit_volume_bbl, 1)} bbl`,
    },
    {
      name: 'Gas',
      unit: 'units',
      low: 0,
      high: 420,
      value: r => r.gas_units,
      shown: r => `${number(r.gas_units)} units`,
    },
  ];
}

function wrap(text: string, width: number): string[] {
  const perLine = Math.max(8, Math.floor(width / 7.2));
  const lines = [''];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last && (last + word).length > perLine) {
      lines.push(`${word} `);
    } else {
      lines[lines.length - 1] = `${last}${word} `;
    }
  }
  return lines;
}

function Strip({
  data,
  start,
  end,
  width,
  height,
}: {
  data: WellReadings;
  start: number;
  end: number;
  width: number;
  height: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const { readings, log } = data;

  const logWidth = Math.min(200, width * 0.24);
  const trackWidth = (width - AXIS - logWidth) / 4;
  const logLeft = AXIS + trackWidth * 4;
  const bottom = height - FOOT;
  const y = (time: number) => TOP + ((time - start) / (end - start)) * (bottom - TOP);
  const tracks = tracksFor(readings);
  const x = (track: Track, index: number, value: number) => {
    const held = Math.max(track.low, Math.min(track.high, value));
    return (
      AXIS +
      index * trackWidth +
      8 +
      ((held - track.low) / (track.high - track.low)) * (trackWidth - 16)
    );
  };
  const points = (track: Track, index: number, value: (r: Reading) => number) =>
    readings.map(
      r => `${x(track, index, value(r)).toFixed(1)},${y(Date.parse(r.timestamp)).toFixed(1)}`
    );

  const minute = 60_000;
  const gridLines: number[] = [];
  for (let t = Math.ceil(start / (2 * minute)) * 2 * minute; t <= end; t += 2 * minute) {
    gridLines.push(t);
  }

  const flow = tracks[0];
  const flowIn = points(flow, 0, r => r.flow_in_gpm);
  const flowOut = points(flow, 0, r => r.flow_out_gpm);

  let nextFree = 0;
  const notes = log.map(entry => {
    const tick = Math.max(TOP, y(Date.parse(entry.timestamp)));
    const lines = [clock(entry.timestamp), ...wrap(entry.detail, logWidth - 10)];
    const top = Math.min(Math.max(nextFree, tick + 14), bottom - LINE * (lines.length - 1));
    nextFree = top + LINE * lines.length + 4;
    return { entry, tick, top, lines };
  });

  const shown = readings[hover ?? readings.length - 1];
  const shownY = y(Date.parse(shown.timestamp));

  return (
    <svg
      width={width}
      height={height}
      role="img"
      aria-label={`${data.well}, ${clock(readings[0].timestamp)} to ${clock(shown.timestamp)}: ${tracks
        .map(t => `${t.name} ${t.shown(shown)}`)
        .join(', ')}`}
      className="block text-[13px]"
      onPointerMove={event => {
        const offset = event.clientY - event.currentTarget.getBoundingClientRect().top;
        const share = (offset - TOP) / (bottom - TOP);
        const index = Math.round(share * (readings.length - 1));
        setHover(index >= 0 && index < readings.length ? index : null);
      }}
      onPointerLeave={() => setHover(null)}
    >
      {/* Work the crew logged, shaded across every track it could explain. */}
      {log
        .filter(entry => entry.duration_min > 0)
        .map(entry => {
          const from = Date.parse(entry.timestamp);
          const top = Math.max(TOP, y(from));
          const until = Math.min(bottom, y(from + entry.duration_min * minute));
          return (
            <rect
              key={entry.timestamp}
              x={AXIS}
              y={top}
              width={width - AXIS}
              height={Math.max(0, until - top)}
              className="fill-slate-400/20"
            />
          );
        })}

      {gridLines.map((t, i) => (
        <g key={t}>
          <line x1={AXIS} x2={logLeft} y1={y(t)} y2={y(t)} className="stroke-border" />
          {(t / minute) % 4 === 0 && y(t) < bottom - 14 && (
            <text key={i} x={0} y={y(t) + 4} className="fill-muted-foreground">
              {clock(new Date(t).toISOString())}
            </text>
          )}
        </g>
      ))}

      {tracks.map((track, i) => {
        const left = AXIS + i * trackWidth;
        return (
          <g key={track.name}>
            <line x1={left} x2={left} y1={0} y2={height} className="stroke-muted-foreground/60" />
            <text x={left + 8} y={17} className="fill-foreground font-semibold">
              {track.name}
            </text>
            <text x={left + 8} y={52} className="fill-muted-foreground">
              {number(track.low)}
            </text>
            <text
              x={left + trackWidth - 8}
              y={52}
              textAnchor="end"
              className="fill-muted-foreground"
            >
              {number(track.high)} {track.unit}
            </text>
          </g>
        );
      })}

      <text x={AXIS + 8} y={34} className="fill-foreground">
        in <tspan className="fill-blue-600 font-semibold dark:fill-blue-400">out</tspan>
      </text>
      <polygon
        points={[...flowIn, ...[...flowOut].reverse()].join(' ')}
        className="fill-red-600/25"
      />
      <polyline
        points={flowIn.join(' ')}
        className="fill-none stroke-foreground"
        strokeWidth={1.8}
      />
      <polyline
        points={flowOut.join(' ')}
        className="fill-none stroke-blue-600 dark:stroke-blue-400"
        strokeWidth={2.2}
      />

      <line
        x1={x(tracks[1], 1, SPP_BASELINE_PSI)}
        x2={x(tracks[1], 1, SPP_BASELINE_PSI)}
        y1={TOP}
        y2={bottom}
        strokeDasharray="4 3"
        className="stroke-muted-foreground"
      />
      {tracks.slice(1).map((track, i) => (
        <polyline
          key={track.name}
          points={points(track, i + 1, track.value).join(' ')}
          className="fill-none stroke-foreground"
          strokeWidth={1.8}
        />
      ))}

      <line x1={logLeft} x2={logLeft} y1={0} y2={height} className="stroke-muted-foreground/60" />
      <text x={logLeft + 10} y={17} className="fill-foreground font-semibold">
        Operations log
      </text>
      {notes.map(({ entry, tick, top, lines }) => (
        <g key={`${entry.timestamp}-${entry.event_type}`}>
          <line x1={logLeft} x2={logLeft + 7} y1={tick} y2={tick} className="stroke-foreground" />
          {lines.map((line, i) => (
            <text
              key={i}
              x={logLeft + 10}
              y={top + i * LINE}
              className={i === 0 ? 'fill-foreground font-semibold' : 'fill-muted-foreground'}
            >
              {line}
            </text>
          ))}
        </g>
      ))}

      <line
        x1={AXIS}
        x2={logLeft}
        y1={shownY}
        y2={shownY}
        className="stroke-foreground"
        strokeWidth={1.5}
      />
      <rect x={0} y={shownY + 2} width={logLeft} height={26} className="fill-foreground" />
      <text x={4} y={shownY + 20} className="fill-background font-semibold">
        {clock(shown.timestamp)}
      </text>
      {tracks.map((track, i) => (
        <text
          key={track.name}
          x={AXIS + i * trackWidth + 8}
          y={shownY + 20}
          className="fill-background font-semibold"
        >
          {track.shown(shown)}
        </text>
      ))}
    </svg>
  );
}

export function StripChart() {
  const { asOf, selected } = useFleet();
  const { data, isError, isPlaceholderData, refetch } = useReadings(asOf);
  const { ref, width, height } = useSize<HTMLDivElement>();
  const well = data?.wells.find(w => w.well === selected);

  return (
    <div ref={ref} className="h-full min-h-0 w-full min-w-0 overflow-auto">
      {isError && (
        <p className="text-sm">
          The readings didn’t load.{' '}
          <button
            type="button"
            className="cursor-pointer font-semibold underline underline-offset-3"
            onClick={() => void refetch()}
          >
            Try again
          </button>
        </p>
      )}
      {/* While a new frame loads, the old chart fades rather than passing as the new one. */}
      {!isError && data && well && well.readings.length > 1 && width > 0 && (
        <div className={isPlaceholderData ? 'opacity-30' : undefined}>
          <Strip
            key={selected}
            data={well}
            start={Date.parse(data.start)}
            end={Date.parse(data.as_of)}
            width={Math.max(MIN_WIDTH, width)}
            height={Math.max(MIN_HEIGHT, height)}
          />
        </div>
      )}
    </div>
  );
}

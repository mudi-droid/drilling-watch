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

import { useEffect } from 'react';
import { MapContainer, TileLayer, Circle, Popup, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { useFleet } from '@/api/fleet/fleet-context';
import { MAP_CENTRE, MAP_LABEL, MAP_ZOOM, WELL_POSITIONS, styleForState } from '@/api/fleet/wells';
import type { FleetWell } from '@/api/fleet/types';

// A circle radius in metres that reads well at zoom 10 on this block.
const CIRCLE_RADIUS_M = 2600;
// The escalation ring and the acknowledged marker sit outside the state circle
// so the state word keeps the well's colour to itself.
const RING_RADIUS_M = 3900;
const ACK_RADIUS_M = 4900;

function InvalidateOnResize() {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

export function FleetMap() {
  const { fleet, asOf, stale, step } = useFleet();

  // Index the newest scores by well so static positions drive placement and
  // the fleet result only drives colour and numbers.
  const byWell = new Map<string, FleetWell>();
  for (const w of fleet ?? []) {
    byWell.set(w.well, w);
  }

  return (
    <div className="relative h-full min-h-0 w-full min-w-0">
      <MapContainer
        center={MAP_CENTRE}
        zoom={MAP_ZOOM}
        scrollWheelZoom={false}
        className="h-full w-full"
        style={{ height: '100%', width: '100%' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <InvalidateOnResize />
        {WELL_POSITIONS.map(pos => {
          const scored = byWell.get(pos.well);
          const style = styleForState(scored?.state);
          const opacity = stale ? 0.4 : 0.85;
          return (
            <Circle
              key={pos.well}
              center={[pos.latitude, pos.longitude]}
              radius={CIRCLE_RADIUS_M}
              pathOptions={{
                color: style.stroke,
                fillColor: style.fill,
                fillOpacity: opacity,
                opacity,
                weight: 2,
              }}
            >
              <Tooltip permanent direction="top" offset={[0, -6]}>
                {pos.well}
              </Tooltip>
              <Popup>
                <div className="text-sm">
                  <div className="font-semibold">{pos.well}</div>
                  <div>state: {scored ? scored.state : 'not scored'}</div>
                  {scored && (
                    <>
                      <div>probability: {scored.probability.toFixed(3)}</div>
                      <div>delta flow: {scored.delta_flow_gpm} gpm</div>
                      <div>pit rate: {scored.pit_rate_bbl_per_min} bbl/min</div>
                      <div>SPP: {scored.spp_psi} psi</div>
                      <div>as of: {scored.as_of}</div>
                      {scored.requires_assessment && <div>awaiting council verdict</div>}
                      {scored.acknowledged && <div>acknowledged by the operator</div>}
                    </>
                  )}
                </div>
              </Popup>
            </Circle>
          );
        })}

        {/* ESCALATION RING - on any well the CODE says needs the council, never
            on the one with the biggest pit gain. This is what the map earns its
            place for: one glance says which well owes a verdict. */}
        {WELL_POSITIONS.map(pos => {
          const scored = byWell.get(pos.well);
          if (!scored?.requires_assessment) {
            return null;
          }
          return (
            <Circle
              key={`${pos.well}-ring`}
              center={[pos.latitude, pos.longitude]}
              radius={RING_RADIUS_M}
              interactive={false}
              pathOptions={{
                color: '#dc2626',
                fillOpacity: 0,
                opacity: stale ? 0.4 : 0.95,
                weight: 3,
                dashArray: '6 6',
              }}
            />
          );
        })}

        {/* ACKNOWLEDGED - visually distinct from the ring, because detected,
            escalated and acknowledged are three different states. Solid, wider,
            and a calmer hue: a human has seen this one. */}
        {WELL_POSITIONS.map(pos => {
          const scored = byWell.get(pos.well);
          if (!scored?.acknowledged) {
            return null;
          }
          return (
            <Circle
              key={`${pos.well}-ack`}
              center={[pos.latitude, pos.longitude]}
              radius={ACK_RADIUS_M}
              interactive={false}
              pathOptions={{
                color: '#0ea5e9',
                fillOpacity: 0,
                opacity: stale ? 0.35 : 0.9,
                weight: 2,
              }}
            />
          );
        })}
      </MapContainer>

      {/* SHOW THE STEP ON THE MAP ITSELF, where Phase 1 showed an as_of, so the
          map can never disagree with the table about which frame is on screen. */}
      <div className="pointer-events-none absolute top-2 left-2 z-[1000] rounded bg-background/85 px-2 py-1 text-xs text-foreground shadow">
        <div className="font-medium">{MAP_LABEL}</div>
        <div className="tabular-nums">
          {step === null ? 'not yet scored' : `step ${step}`}
          {asOf ? ` \u00b7 as of ${asOf}` : ''}
          {stale && asOf ? ' (stale)' : ''}
        </div>
      </div>
    </div>
  );
}

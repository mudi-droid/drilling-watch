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

// STATIC UI METADATA from the agent spec's `wells` block. Not a model input,
// never evidence, never scored. Coordinates are ILLUSTRATIVE - four wells on
// one offshore block for a demo, not a real operator's positions.
export interface WellPosition {
  well: string;
  latitude: number;
  longitude: number;
}

export const WELL_POSITIONS: WellPosition[] = [
  { well: 'GUY-001', latitude: 7.42, longitude: -57.12 },
  { well: 'GUY-002', latitude: 7.35, longitude: -57.04 },
  { well: 'GUY-003', latitude: 7.48, longitude: -56.98 },
  { well: 'GUY-004', latitude: 7.29, longitude: -57.19 },
];

export const MAP_LABEL = 'Illustrative positions';

// The pressure a well runs at with nothing wrong. SPP_BASELINE_PSI in agent/agent/physics.py.
export const SPP_BASELINE_PSI = 3025;

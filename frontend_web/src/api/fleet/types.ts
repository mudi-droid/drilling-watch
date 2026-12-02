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

// The shape returned by the agent's get_fleet_status tool (one entry per well).
// Phase 2 adds step, playhead, acknowledged and requires_assessment; every one of
// them is computed in the agent, never here.
export interface FleetWell {
  well: string;
  as_of: string;
  step: number;
  playhead: number;
  probability: number;
  well_event: boolean;
  incident: 'kick' | 'lost_circulation' | null;
  state: string;
  delta_flow_gpm: number;
  pit_rate_bbl_per_min: number;
  spp_psi: number;
  gas_units: number;
  acknowledged: boolean;
  requires_assessment: boolean;
  latitude: number;
  longitude: number;
}

export interface FleetStatusResult {
  fleet?: FleetWell[];
  error?: string;
}

// One member's position in the council brief.
export interface CouncilPosition {
  position: string;
  reasoning?: string;
}

// assess_incident's `verdict`. It carries the step it was computed for, which is
// what lets the panel refuse a verdict belonging to a frame we have stepped away
// from. urgency is a closed list of three.
export interface Verdict {
  well?: string;
  step: number;
  incident: string | null;
  probability: number;
  urgency: 'routine' | 'elevated' | 'immediate' | string;
  company_man: string | CouncilPosition;
  well_control: string | CouncilPosition;
  actions: string[];
  veto_applied: boolean;
  ops_log_explains: boolean;
}

export interface AssessIncidentResult {
  brief?: string;
  verdict?: Verdict;
  error?: string;
}

// One operations-log entry. The agent splits the log into entries that could
// account for a reading and entries that could not; `finished` marks a transfer
// that has ENDED, which reads as history rather than a live explanation.
export interface OpsLogEntry {
  timestamp: string;
  well?: string;
  event_type: string;
  detail?: string;
  description?: string;
  volume_bbl?: number;
  duration_min?: number;
  [key: string]: unknown;
}

export interface OpsLogResult {
  entries?: OpsLogEntry[];
  explanatory?: OpsLogEntry[];
  stale_explanatory?: OpsLogEntry[];
  error?: string;
}

// An ops-log entry as the panel holds it: stamped with the step it was read at,
// and with the explanatory split flattened onto the row.
export interface ScopedOpsLogEntry extends OpsLogEntry {
  step: number;
  explanatory: boolean;
  finished: boolean;
}

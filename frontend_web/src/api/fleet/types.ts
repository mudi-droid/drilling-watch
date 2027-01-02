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
  // What the operator chose, while it still holds. Computed in the agent.
  decision?: StandingDecision | null;
  // What the operator chose at an earlier step, when this well is waiting again.
  earlier_decision?: EarlierDecision | null;
  latitude: number;
  longitude: number;
}

// Keep in step with VALID_DECISIONS in agent/agent/playhead.py.
export type DecisionChoice = 'shut_in' | 'flow_check' | 'stand_down';

export interface StandingDecision {
  choice: DecisionChoice;
  step: number;
  as_of: string;
}

// The readings are from when they chose. trend is null when it can't be known.
export interface EarlierDecision extends StandingDecision {
  trend: 'worse' | 'better' | 'mixed' | 'steady' | 'new_event' | null;
  delta_flow_gpm: number;
  spp_psi: number;
}

export interface FleetStatusResult {
  fleet?: FleetWell[];
  // False when the question named another moment. Absent in older chats.
  on_screen?: boolean;
  error?: string;
}

// assess_incident's `verdict`. It carries the step it was computed for, which is
// what lets the panel refuse a verdict belonging to a frame we have stepped away
// from. urgency is a closed list of three.
export type Urgency = 'routine' | 'elevated' | 'immediate';

export interface Verdict {
  well?: string;
  step: number;
  incident: string | null;
  probability: number;
  urgency: Urgency;
  company_man: string;
  well_control: string;
  actions: string[];
  veto_applied: boolean;
  ops_log_explains: boolean;
  // Absent on verdicts saved in older chats.
  company_man_urgency?: Urgency;
  well_control_urgency?: Urgency;
  delta_flow_gpm?: number;
  spp_psi?: number;
}

export interface AssessIncidentResult {
  brief?: string;
  verdict?: Verdict;
  error?: string;
}

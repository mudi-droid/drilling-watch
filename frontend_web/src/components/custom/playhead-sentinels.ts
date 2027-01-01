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

// These MUST match agent/agent/playhead.py. The button sends the marker as an ordinary
// agent turn; the agent's move node matches it and moves the playhead.
export const SENTINEL_NEXT = '[[PLAYHEAD:NEXT]]';
export const SENTINEL_BACK = '[[PLAYHEAD:BACK]]';
export const SENTINEL_RESET = '[[PLAYHEAD:RESET]]';

// 720 rows per well, base 24, 40 rows per step gives steps 0 to 17. The agent derives
// this from the CSV in playhead.py; it is repeated here only for the display.
export const LAST_STEP = 17;

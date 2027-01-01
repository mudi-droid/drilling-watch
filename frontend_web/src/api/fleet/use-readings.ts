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

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import apiClient from '@/api/apiClient';

export interface Reading {
  timestamp: string;
  flow_in_gpm: number;
  flow_out_gpm: number;
  spp_psi: number;
  gas_units: number;
  pit_volume_bbl: number;
}

export interface LogEntry {
  timestamp: string;
  event_type: string;
  duration_min: number;
  detail: string;
}

export interface WellReadings {
  well: string;
  readings: Reading[];
  log: LogEntry[];
}

export interface ReadingsResponse {
  start: string;
  as_of: string;
  wells: WellReadings[];
}

// The 15 minutes that end at the frame on screen.
export function useReadings(asOf: string | null) {
  return useQuery({
    queryKey: ['readings', asOf],
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<ReadingsResponse>('/v1/readings', {
        params: { as_of: asOf },
        signal,
      });
      return data;
    },
    enabled: asOf !== null,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
}

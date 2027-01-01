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

import { useSearchParams } from 'react-router-dom';
import { useFleet } from '@/api/fleet/fleet-context';

// Opens a well's chart from the chat, from either screen.
export function ShowWell({ well }: { well: string }) {
  const { select } = useFleet();
  const [, setParams] = useSearchParams();
  return (
    <button
      type="button"
      className="cursor-pointer font-semibold text-blue-700 underline underline-offset-3 dark:text-blue-400"
      onClick={() => {
        select(well);
        setParams({});
      }}
    >
      Show {well}
    </button>
  );
}

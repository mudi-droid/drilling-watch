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
import type { CouncilPosition, Verdict } from '@/api/fleet/types';
import { cn } from '@/lib/utils';

const URGENCY_CLASS: Record<string, string> = {
  immediate: 'text-red-700 dark:text-red-400',
  elevated: 'text-orange-700 dark:text-orange-400',
  routine: 'text-emerald-700 dark:text-emerald-400',
};

function positionText(value: string | CouncilPosition | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return [value.position, value.reasoning].filter(Boolean).join(' - ');
}

function VerdictCard({ verdict }: { verdict: Verdict }) {
  return (
    <div className="rounded border border-border p-2">
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="font-semibold">{verdict.well}</span>
        <span className="min-w-0 truncate">{verdict.incident ?? 'no incident named'}</span>
        <span
          className={cn(
            'ml-auto shrink-0 text-xs font-semibold uppercase',
            URGENCY_CLASS[verdict.urgency] ?? 'text-foreground'
          )}
        >
          {verdict.urgency}
        </span>
      </div>
      <dl className="mt-1 space-y-0.5 text-sm">
        <div>
          <dt className="inline font-medium">Company Man: </dt>
          <dd className="inline text-muted-foreground">{positionText(verdict.company_man)}</dd>
        </div>
        <div>
          <dt className="inline font-medium">Well Control: </dt>
          <dd className="inline text-muted-foreground">{positionText(verdict.well_control)}</dd>
        </div>
      </dl>
      {verdict.veto_applied && (
        <div className="mt-1 text-xs font-medium text-orange-700 dark:text-orange-400">
          Well Control veto applied
        </div>
      )}
      {verdict.ops_log_explains && (
        <div className="mt-1 text-xs text-muted-foreground">
          The operations log accounts for this reading.
        </div>
      )}
      {verdict.actions?.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
          {verdict.actions.map(action => (
            <li key={action}>{action}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function VerdictPanel() {
  const { fleet, verdicts } = useFleet();

  // A routine verdict carries no panel; immediate and elevated do.
  const shown = Object.values(verdicts).filter(v => v.urgency !== 'routine');

  // "NO WELL IS ESCALATED" MUST BE TRUE WHEN YOU SAY IT. A well the code has
  // flagged with no verdict back yet is NOT an all-clear, and saying nothing
  // here is the one mistake this application exists to prevent.
  const awaiting = (fleet ?? []).filter(
    w => w.requires_assessment && !verdicts[w.well]
  );

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
      <div className="shrink-0 px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Verdict &mdash; escalated only
      </div>
      <div className="min-h-0 w-full min-w-0 flex-1 space-y-2 overflow-y-auto px-3 pb-2">
        {awaiting.map(w => (
          <div
            key={`${w.well}-awaiting`}
            className="rounded border border-red-500/60 bg-red-50/60 p-2 text-sm dark:bg-red-500/10"
          >
            <div className="font-semibold text-red-700 dark:text-red-400">
              {w.well} is at or above the class boundary
            </div>
            <div className="text-muted-foreground">
              Probability {w.probability.toFixed(3)}, with nothing in the log to account for it.
              No verdict has come back for this frame yet.
            </div>
          </div>
        ))}

        {shown.map(verdict => (
          <VerdictCard key={verdict.well} verdict={verdict} />
        ))}

        {awaiting.length === 0 && shown.length === 0 && (
          <div className="py-2 text-sm text-muted-foreground">
            {fleet === null ? 'Nothing scored yet.' : 'No well is escalated on this frame.'}
          </div>
        )}
      </div>
    </div>
  );
}

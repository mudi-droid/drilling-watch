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
import { URGENCY_CALL } from '@/api/fleet/decisions';
import { number } from '@/api/fleet/format';
import type { Urgency, Verdict } from '@/api/fleet/types';
import { SPP_BASELINE_PSI } from '@/api/fleet/wells';
import { ShowWell } from '@/components/custom/ShowWell';
import { cn } from '@/lib/utils';

function heading(urgency: Urgency, well: string): string {
  if (urgency === 'immediate') return `Shut in ${well} now.`;
  if (urgency === 'elevated') return `Stop and run a flow check on ${well}.`;
  return `${well} needs no action.`;
}

function readings(verdict: Verdict): string {
  if (verdict.delta_flow_gpm === undefined || verdict.spp_psi === undefined) {
    return '';
  }
  const more = verdict.delta_flow_gpm >= 0 ? 'more' : 'less';
  return `${number(Math.abs(verdict.delta_flow_gpm))} gpm ${more} is coming out than going in, and standpipe pressure is ${number(verdict.spp_psi)} psi against a normal ${number(SPP_BASELINE_PSI)}. `;
}

// The council's verdict, built only from the tool result: the actions are the agent's own
// wording, never the LLM's.
export function CouncilCard({ verdict }: { verdict: Verdict }) {
  const { step } = useFleet();
  const well = verdict.well ?? 'The well';
  const old = step !== null && verdict.step !== step;
  const opinions = [
    { name: 'Well Control', call: verdict.well_control_urgency, text: verdict.well_control },
    { name: 'Company Man', call: verdict.company_man_urgency, text: verdict.company_man },
  ];

  return (
    <article className={cn('space-y-2', old && 'opacity-60')} data-testid={`council-${well}`}>
      <h3 className="text-lg leading-snug font-semibold">{heading(verdict.urgency, well)}</h3>
      <p>
        {readings(verdict)}
        {verdict.ops_log_explains
          ? 'The operations log accounts for it. '
          : 'Nothing in the log explains it. '}
        The model gives {verdict.probability.toFixed(3)}.{' '}
        {verdict.well && <ShowWell well={verdict.well} />}
      </p>
      <ol className="list-decimal space-y-1 pl-5">
        {verdict.actions.map(action => (
          <li key={action}>{action}</li>
        ))}
      </ol>
      <dl className="space-y-1">
        {opinions.map(({ name, call, text }) => (
          <div key={name}>
            <dt className="inline font-semibold">
              {name}
              {call ? `, ${URGENCY_CALL[call]}` : ''}:{' '}
            </dt>
            <dd className="inline">{text}</dd>
          </div>
        ))}
      </dl>
      {verdict.veto_applied && <p>They disagree, so Well Control decides.</p>}
      {old && <p className="text-sm">This was for step {verdict.step}, not the one on screen.</p>}
    </article>
  );
}

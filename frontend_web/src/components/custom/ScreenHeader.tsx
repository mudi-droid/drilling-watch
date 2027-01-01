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

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useFleet } from '@/api/fleet/fleet-context';
import { clock } from '@/api/fleet/format';
import { useChatContext } from '@/components/block/chat';
import {
  LAST_STEP,
  SENTINEL_BACK,
  SENTINEL_NEXT,
  SENTINEL_RESET,
} from '@/components/custom/playhead-sentinels';
import { Button } from '@/components/ui/button';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';

export type Screen = 'wells' | 'map';

const SCREENS: { id: Screen; label: string }[] = [
  { id: 'wells', label: 'Wells' },
  { id: 'map', label: 'Map' },
];

export function ScreenHeader({
  screen,
  onScreen,
}: {
  screen: Screen;
  onScreen: (screen: Screen) => void;
}) {
  const { sendMessage, isAgentRunning } = useChatContext();
  const { step, asOf } = useFleet();
  // The screen is fed by tool results, so each control sends an ordinary agent turn
  // carrying its marker, and the agent's move node fires for that turn only.
  const send = (marker: string) => {
    if (!isAgentRunning) {
      void sendMessage(marker);
    }
  };

  return (
    <header className="flex w-full min-w-0 shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-border px-4 py-1.5">
      <div className="flex items-center gap-2">
        <SidebarTrigger />
        <h1 className="text-base font-semibold whitespace-nowrap">Drilling Watch</h1>
      </div>

      <nav aria-label="Screens" className="flex gap-1">
        {SCREENS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-current={screen === id ? 'page' : undefined}
            onClick={() => onScreen(id)}
            className={cn(
              'cursor-pointer rounded-md px-3 py-1.5 font-semibold',
              'focus-visible:outline-2 focus-visible:outline-ring',
              screen === id ? 'bg-slate-400/25' : 'text-muted-foreground hover:bg-slate-400/10'
            )}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="ml-auto flex items-center gap-2">
        {asOf && <span className="font-semibold tabular-nums">{clock(asOf, true)}</span>}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => send(SENTINEL_BACK)}
          disabled={isAgentRunning || (step !== null && step <= 0)}
          aria-label="Back one step"
        >
          <ChevronLeft />
        </Button>
        <span className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">
          Step {step ?? '-'} of {LAST_STEP}
        </span>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => send(SENTINEL_NEXT)}
          disabled={isAgentRunning || (step !== null && step >= LAST_STEP)}
          aria-label="Next step"
        >
          <ChevronRight />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => send(SENTINEL_RESET)}
          disabled={isAgentRunning}
          aria-label="Start the hour again"
        >
          Reset
        </Button>
      </div>
    </header>
  );
}

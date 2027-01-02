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

import { useMemo } from 'react';
import { readableDecision } from '@/api/fleet/decisions';
import type { AssessIncidentResult, Verdict } from '@/api/fleet/types';
import { Markdown } from '@/components/block/markdown';
import { ChatError, ChatMessageMemo, ThinkingEvent } from '@/components/block/chat';
import { ToolInvocationPart } from '@/components/block/chat/chat-message';
import {
  isErrorStateEvent,
  isMessageStateEvent,
  isThinkingEvent,
  isToolInvocationPart,
  type ChatMessageEvent,
  type ChatStateEvent,
  type ToolInvocationUIPart,
} from '@/components/block/chat/types';
import { CouncilCard } from '@/components/custom/CouncilCard';
import {
  SENTINEL_BACK,
  SENTINEL_NEXT,
  SENTINEL_RESET,
} from '@/components/custom/playhead-sentinels';

const TOOL_LABELS: Record<string, string> = {
  get_fleet_status: 'read the wells',
  score_well: 'scored a well',
  get_well_telemetry: 'read the telemetry',
  get_ops_log: 'read the operations log',
  get_shift_handover: 'gathered the handover',
  assess_incident: 'asked the council',
  acknowledge_incident: 'recorded that you’ve seen it',
  reset_fleet: 'reset the hour',
};

// A button's turn goes on the wire as a marker so the agent's move node can recognise
// it. Show the operator what they pressed, not the marker.
const SENTINEL_LABELS: Record<string, string> = {
  [SENTINEL_NEXT]: 'Next step',
  [SENTINEL_BACK]: 'Back a step',
  [SENTINEL_RESET]: 'Start the hour again',
};

export function readable(text: string): string {
  return SENTINEL_LABELS[text.trim()] ?? readableDecision(text) ?? text;
}

export type ChatItem =
  | { kind: 'event'; id: string; event: ChatStateEvent }
  | { kind: 'verdict'; id: string; verdict: Verdict }
  | { kind: 'tools'; id: string; parts: ToolInvocationUIPart[] };

function verdictOf(part: ToolInvocationUIPart): Verdict | undefined {
  const { toolName, result } = part.toolInvocation;
  if (toolName !== 'assess_incident' || !result) return undefined;
  try {
    return (JSON.parse(result) as AssessIncidentResult).verdict;
  } catch {
    return undefined;
  }
}

// Turn the raw event list into what an operator reads: the council's verdict as a card,
// every other run of tool calls as one line, and no framework steps.
export function toChatItems(events: ChatStateEvent[]): ChatItem[] {
  const items: ChatItem[] = [];
  for (const event of events) {
    if (!isMessageStateEvent(event)) {
      if (isErrorStateEvent(event) || isThinkingEvent(event)) {
        items.push({ kind: 'event', id: event.value.id, event });
      }
      continue;
    }
    const parts = event.value.content.parts;
    const tools = parts.filter(isToolInvocationPart);
    if (tools.length === 0 || tools.length !== parts.length) {
      items.push({ kind: 'event', id: event.value.id, event });
      continue;
    }
    tools.forEach((part, i) => {
      const id = `${event.value.id}-${i}`;
      const verdict = verdictOf(part);
      const last = items[items.length - 1];
      if (verdict) {
        items.push({ kind: 'verdict', id, verdict });
      } else if (last?.kind === 'tools') {
        last.parts.push(part);
      } else {
        items.push({ kind: 'tools', id, parts: [part] });
      }
    });
  }
  return items;
}

function ToolLine({ parts }: { parts: ToolInvocationUIPart[] }) {
  const names = [...new Set(parts.map(p => p.toolInvocation.toolName))];
  const text = names.map(n => TOOL_LABELS[n] ?? n).join(', ');
  return (
    <details className="text-sm text-muted-foreground">
      <summary className="cursor-pointer">{text.charAt(0).toUpperCase() + text.slice(1)}</summary>
      {parts.map((part, i) => (
        <ToolInvocationPart key={part.toolInvocation.toolCallId ?? i} part={part} />
      ))}
    </details>
  );
}

function Message({ message }: { message: ChatMessageEvent }) {
  const { id, role, type = 'default', content } = message;
  const plain = content.parts.every(p => p.type === 'text');
  if (!plain || (role !== 'user' && role !== 'assistant')) {
    return <ChatMessageMemo {...message} />;
  }
  const text = content.parts.map(p => (p.type === 'text' ? p.text : '')).join('\n');
  return (
    <div
      data-testid={`${type}-${role}-message-${id}`}
      className={
        role === 'user'
          ? 'relative max-w-[86%] self-end rounded-xl bg-slate-400/20 px-3.5 py-2 break-words'
          : 'relative min-w-0 break-words'
      }
    >
      <span className="sr-only">{role}</span>
      {role === 'user' ? readable(text) : <Markdown>{text}</Markdown>}
    </div>
  );
}

export function WatcherMessages({ events }: { events: ChatStateEvent[] }) {
  const items = useMemo(() => toChatItems(events), [events]);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {items.map(item => {
        if (item.kind === 'verdict') {
          return <CouncilCard key={item.id} verdict={item.verdict} />;
        }
        if (item.kind === 'tools') {
          return <ToolLine key={item.id} parts={item.parts} />;
        }
        if (isErrorStateEvent(item.event)) {
          return <ChatError key={item.id} {...item.event.value} />;
        }
        if (isMessageStateEvent(item.event)) {
          return <Message key={item.id} message={item.event.value} />;
        }
        return <ThinkingEvent key={item.id} />;
      })}
    </div>
  );
}

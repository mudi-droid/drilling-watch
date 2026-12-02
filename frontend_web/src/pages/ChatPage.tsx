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

'use client';
import React, { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { v4 as uuid } from 'uuid';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Chat,
  useChatScroll,
  useChatContext,
  ChatMessages,
  ChatProgress,
  ChatTextInput,
  ChatError,
  ChatMessageMemo,
  StepEvent,
  ThinkingEvent,
  ChatProvider,
  StartNewChat,
} from '@/components/block/chat';
import {
  isErrorStateEvent,
  isMessageStateEvent,
  isStepStateEvent,
  isThinkingEvent,
} from '@/components/block/chat/types';
import { type MessageResponse } from '@/api/chat/types';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useMainLayout } from '@/components/block/chat/main-layout-context';
import { FleetProvider, useFleet } from '@/api/fleet/fleet-context';
import { FleetMap } from '@/components/custom/FleetMap';
import { FleetTable } from '@/components/custom/FleetTable';
import { OpsLogPanel } from '@/components/custom/OpsLogPanel';
import { VerdictPanel } from '@/components/custom/VerdictPanel';
import {
  PlayheadNav,
  SENTINEL_BACK,
  SENTINEL_NEXT,
  SENTINEL_RESET,
} from '@/components/custom/PlayheadNav';

const initialMessages: MessageResponse[] = [
  {
    id: uuid(),
    role: 'assistant',
    content: {
      format: 2,
      parts: [
        {
          type: 'text',
          text: `I'm the Watcher for the four-well fleet above. The controls move the hour; questions never do. Ask "what's the fleet doing?", or about one well, and I'll answer about the frame you're looking at.`,
        },
      ],
    },
    createdAt: new Date(),
    type: 'initial',
  },
];

// A button's turn goes on the wire as a sentinel so the agent's move node can
// recognise it. Show the operator the label they pressed, not the marker.
const SENTINEL_LABELS: Record<string, string> = {
  [SENTINEL_NEXT]: 'Next step',
  [SENTINEL_BACK]: 'Back a step',
  [SENTINEL_RESET]: 'Reset fleet',
};

function relabelSentinels<T>(event: T): T {
  const value = (event as { value?: unknown })?.value as
    | { content?: { parts?: { type?: string; text?: string }[] } }
    | undefined;
  const parts = value?.content?.parts;
  if (!parts) {
    return event;
  }
  let touched = false;
  const next = parts.map(part => {
    const label = part?.text ? SENTINEL_LABELS[part.text.trim()] : undefined;
    if (!label) {
      return part;
    }
    touched = true;
    return { ...part, text: label };
  });
  if (!touched) {
    return event;
  }
  return {
    ...(event as object),
    value: { ...value, content: { ...value?.content, parts: next } },
  } as T;
}

export interface ChatPageContentProps {
  chatId: string;
  hasChat: boolean;
  isNewChat: boolean;
  isLoadingChats: boolean;
  addChatHandler: () => void;
}

export function ChatImplementation({ chatId }: { chatId: string }) {
  const {
    sendMessage,
    userInput,
    setUserInput,
    combinedEvents,
    progress,
    deleteProgress,
    isLoadingHistory,
    isAgentRunning,
  } = useChatContext();

  const { scrollContainerRef, onChatScroll } = useChatScroll({
    chatId,
    events: combinedEvents,
  });

  const displayEvents = useMemo(
    () => (combinedEvents ?? []).map(relabelSentinels),
    [combinedEvents]
  );

  return (
    // min-w-0 all the way down the chain: one line of get_fleet_status JSON in
    // the chat's <pre> is thousands of pixels wide, and without it the whole
    // screen widens to fit and every table column but the first leaves the
    // viewport. overflow-x-auto alone does not prevent this.
    <div className="flex h-svh w-full min-w-0 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(22rem,40%)] lg:grid-rows-[minmax(0,1fr)]">
      <section
        aria-label="Fleet dashboard"
        className="flex min-h-0 min-w-0 shrink-0 flex-col border-b border-border lg:border-r lg:border-b-0"
      >
        <PlayheadNav />

        {/* Leaflet renders nothing in a zero-height parent, so the map keeps an
            explicit height. */}
        <div className="h-[20vh] min-h-[140px] w-full min-w-0 shrink-0 border-b border-border lg:h-[35%] lg:min-h-[200px]">
          <FleetMap />
        </div>

        <div className="h-[9.5rem] w-full min-w-0 shrink-0 border-b border-border lg:h-auto">
          <FleetTable />
        </div>

        {/* Each child scrolls itself, or the verdict panel grows past its box as
            soon as the council returns three actions. */}
        <div className="grid h-[8.5rem] w-full min-w-0 shrink-0 grid-cols-1 md:grid-cols-2 lg:h-auto lg:min-h-[10rem] lg:flex-1 lg:shrink">
          <div className="min-h-0 min-w-0 border-b border-border md:border-r md:border-b-0">
            <OpsLogPanel />
          </div>
          <div className="min-h-0 min-w-0">
            <VerdictPanel />
          </div>
        </div>
      </section>

      {/* flex-1 min-h-0 rather than a viewport-unit guess about a window we
          have not seen. */}
      <section
        aria-label="Chat"
        className="flex min-h-[14rem] w-full min-w-0 flex-1 flex-col p-4 lg:min-h-0"
      >
        <Chat initialMessages={initialMessages}>
          <ScrollArea
            className="mb-5 min-h-0 w-full min-w-0 flex-1"
            scrollViewportRef={scrollContainerRef}
            onWheel={onChatScroll}
          >
            <div className="w-full min-w-0 justify-self-center">
              <ChatMessages isLoading={isLoadingHistory} messages={displayEvents} chatId={chatId}>
                {displayEvents &&
                  displayEvents.map(m => {
                    if (isErrorStateEvent(m)) {
                      return <ChatError key={m.value.id} {...m.value} />;
                    }
                    if (isMessageStateEvent(m)) {
                      return <ChatMessageMemo key={m.value.id} {...m.value} />;
                    }
                    if (isStepStateEvent(m)) {
                      return <StepEvent key={m.value.id} {...m.value} />;
                    }
                    if (isThinkingEvent(m)) {
                      return <ThinkingEvent key={m.type} />;
                    }
                  })}
              </ChatMessages>
              <ChatProgress progress={progress || {}} deleteProgress={deleteProgress} />
            </div>
          </ScrollArea>

          <ChatTextInput
            userInput={userInput}
            setUserInput={setUserInput}
            onSubmit={sendMessage}
            runningAgent={isAgentRunning}
          />
        </Chat>
      </section>
    </div>
  );
}

export const ChatPage: React.FC = () => {
  const { chatId } = useParams<{ chatId: string }>();
  const { hasChat, isNewChat, isLoadingChats, addChatHandler, refetchChats } = useMainLayout();

  if (!chatId) {
    return null;
  }

  if (isLoadingChats) {
    return (
      <div className="flex w-full flex-1 flex-col space-y-4 p-4">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }

  if (!hasChat) {
    return <StartNewChat createChat={addChatHandler} />;
  }

  return (
    <FleetProvider>
      <ChatWithFleet chatId={chatId} isNewChat={isNewChat} refetchChats={refetchChats} />
    </FleetProvider>
  );
};

function ChatWithFleet({
  chatId,
  isNewChat,
  refetchChats,
}: {
  chatId: string;
  isNewChat: boolean;
  refetchChats: () => Promise<unknown>;
}) {
  // The subscriber lets this chat feed the map, the table, the log and the
  // verdict panel from the tool event stream.
  const { subscriber } = useFleet();
  return (
    <ChatProvider
      chatId={chatId}
      runInBackground={true}
      isNewChat={isNewChat}
      refetchChats={refetchChats}
      subscriber={subscriber}
    >
      <ChatImplementation chatId={chatId} />
    </ChatProvider>
  );
}

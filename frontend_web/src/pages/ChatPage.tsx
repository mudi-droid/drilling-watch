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
import React from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { v4 as uuid } from 'uuid';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Chat,
  useChatScroll,
  useChatContext,
  ChatMessages,
  ChatProgress,
  ChatTextInput,
  ChatProvider,
  StartNewChat,
} from '@/components/block/chat';
import { type MessageResponse } from '@/api/chat/types';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useMainLayout } from '@/components/block/chat/main-layout-context';
import { FleetProvider, useFleet } from '@/api/fleet/fleet-context';
import { DecisionBar } from '@/components/custom/DecisionBar';
import { ScreenHeader, type Screen } from '@/components/custom/ScreenHeader';
import { StripChart } from '@/components/custom/StripChart';
import { WatcherMessages } from '@/components/custom/WatcherMessages';
import { WellMap } from '@/components/custom/WellMap';
import { WellTabs } from '@/components/custom/WellTabs';

const FIRST_QUESTION = 'What’s the fleet doing?';

const initialMessages: MessageResponse[] = [
  {
    id: uuid(),
    role: 'assistant',
    content: {
      format: 2,
      parts: [
        {
          type: 'text',
          text: 'I watch the four wells on this screen. Ask about any of them, or about the whole fleet. Questions never move the clock; only the arrows at the top do. When a well needs a decision, the buttons appear below.',
        },
      ],
    },
    createdAt: new Date(),
    type: 'initial',
  },
];

export interface ChatPageContentProps {
  chatId: string;
  hasChat: boolean;
  isNewChat: boolean;
  isLoadingChats: boolean;
  addChatHandler: () => void;
}

// What the decision rests on: one well's readings, or where the wells are.
function Evidence({ screen, onOpenChart }: { screen: Screen; onOpenChart: () => void }) {
  const { fleet, stale } = useFleet();
  const { sendMessage, isAgentRunning } = useChatContext();

  if (fleet === null) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="max-w-sm">
          {isAgentRunning ? 'Reading the wells…' : 'The wells haven’t been read in this chat yet.'}
        </p>
        {!isAgentRunning && (
          <Button onClick={() => void sendMessage(FIRST_QUESTION)}>Read the wells</Button>
        )}
      </div>
    );
  }

  return (
    <>
      {stale && (
        <p className="shrink-0 border-b border-border px-4 py-1.5 text-sm text-muted-foreground">
          The last answer didn’t read the wells again, so this is the earlier reading.
        </p>
      )}
      {screen === 'map' ? (
        <div className="min-h-0 flex-1">
          <WellMap onOpenChart={onOpenChart} />
        </div>
      ) : (
        <>
          <WellTabs />
          <div className="min-h-0 flex-1 py-3 pr-3 pl-4">
            <StripChart />
          </div>
        </>
      )}
    </>
  );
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
  // In the address so that Back works. Both screens share this page's chat and readings.
  const [params, setParams] = useSearchParams();
  const screen: Screen = params.get('view') === 'map' ? 'map' : 'wells';
  const showScreen = (next: Screen) => setParams(next === 'map' ? { view: 'map' } : {});

  const { scrollContainerRef, onChatScroll } = useChatScroll({
    chatId,
    events: combinedEvents,
  });

  return (
    // min-w-0 all the way down the chain: one line of tool JSON in the chat is thousands
    // of pixels wide, and without it the whole screen widens to fit.
    <div className="flex min-h-svh w-full min-w-0 flex-col lg:h-svh">
      <ScreenHeader screen={screen} onScreen={showScreen} />
      <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(26rem,40%)] lg:grid-rows-[minmax(0,1fr)]">
        <section
          aria-label={screen === 'map' ? 'Map' : 'Readings'}
          className="flex h-[70svh] min-h-0 min-w-0 shrink-0 flex-col border-b border-border lg:h-auto lg:border-r lg:border-b-0"
        >
          <Evidence screen={screen} onOpenChart={() => showScreen('wells')} />
        </section>

        <section
          aria-label="Chat"
          className="flex h-[90svh] min-h-0 w-full min-w-0 shrink-0 flex-col lg:h-auto"
        >
          <Chat initialMessages={initialMessages} className="gap-0 p-0">
            <ScrollArea
              className="min-h-0 w-full min-w-0 flex-1"
              scrollViewportRef={scrollContainerRef}
              onWheel={onChatScroll}
            >
              <div className="w-full min-w-0 px-6 py-4">
                <ChatMessages
                  isLoading={isLoadingHistory}
                  messages={combinedEvents}
                  chatId={chatId}
                >
                  <WatcherMessages events={combinedEvents} />
                </ChatMessages>
                <ChatProgress progress={progress || {}} deleteProgress={deleteProgress} />
              </div>
            </ScrollArea>

            <DecisionBar />
            <div className="shrink-0 border-t border-border px-6 py-3">
              <ChatTextInput
                userInput={userInput}
                setUserInput={setUserInput}
                onSubmit={sendMessage}
                runningAgent={isAgentRunning}
                placeholder="Ask about a well"
              />
            </div>
          </Chat>
        </section>
      </div>
    </div>
  );
}

export const ChatPage: React.FC = () => {
  const { chatId } = useParams<{ chatId: string }>();
  const { hasChat, isNewChat, isLoadingChats, addChatHandler, refetchChats } = useMainLayout();

  if (!chatId) {
    return null;
  }

  // Only before there is a chat to show. If the first load of the list failed, it loads
  // again after a question, and swapping the page out then would drop the readings.
  if (isLoadingChats && !hasChat) {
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
  // The subscriber lets this chat feed the chart, the map and the decisions from the
  // tool event stream.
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

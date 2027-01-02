import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatPage } from '../src/pages/ChatPage';

const layout = { hasChat: true, isNewChat: true, isLoadingChats: false };
const unmounted = vi.fn();

vi.mock('@/components/block/chat/main-layout-context', () => ({
  useMainLayout: () => ({ ...layout, addChatHandler: vi.fn(), refetchChats: vi.fn() }),
}));

vi.mock('@/components/block/chat', async () => {
  const { useEffect } = await import('react');
  return {
    StartNewChat: () => <p>Start a chat</p>,
    ChatProvider: () => {
      useEffect(() => unmounted, []);
      return <p>The chat</p>;
    },
  };
});

const page = () => (
  <MemoryRouter initialEntries={['/chat/abc']}>
    <Routes>
      <Route path="/chat/:chatId" element={<ChatPage />} />
    </Routes>
  </MemoryRouter>
);

describe('ChatPage', () => {
  beforeEach(() => {
    Object.assign(layout, { hasChat: true, isLoadingChats: false });
    unmounted.mockClear();
  });

  it('keeps the open chat, and its readings, while the chat list loads again', () => {
    const { rerender } = render(page());
    layout.isLoadingChats = true;
    rerender(page());
    expect(screen.getByText('The chat')).toBeInTheDocument();
    expect(unmounted).not.toHaveBeenCalled();
  });

  it('waits for the list when there is no chat yet', () => {
    Object.assign(layout, { hasChat: false, isLoadingChats: true });
    render(page());
    expect(screen.queryByText('Start a chat')).not.toBeInTheDocument();
    expect(screen.queryByText('The chat')).not.toBeInTheDocument();
  });
});

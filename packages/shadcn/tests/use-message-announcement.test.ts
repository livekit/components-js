import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ReceivedMessage } from '@livekit/components-react';
import {
  useMessageAnnouncement,
  type UseMessageAnnouncementOptions,
} from '@/hooks/agents-ui/use-message-announcement';

const message = (id: string, text: string, from: object = { isAgent: true }): ReceivedMessage => ({
  id,
  timestamp: 1,
  type: 'agentTranscript',
  from: { isLocal: false, ...from } as any,
  message: text,
});

function renderAnnouncements(options?: UseMessageAnnouncementOptions) {
  const initialProps: { messages: ReceivedMessage[] } = { messages: [] };
  const { result, rerender } = renderHook(
    ({ messages }) => useMessageAnnouncement(messages, options),
    { initialProps },
  );
  return {
    receive: (...messages: ReceivedMessage[]) => {
      rerender({ messages });
      act(() => vi.advanceTimersByTime(1000));
    },
    texts: () => result.current.map(({ text }) => text),
  };
}

// AgentChatTranscript's tests cover which messages are announced, and when
describe('useMessageAnnouncement', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('names the agent by default', () => {
    const { receive, texts } = renderAnnouncements();
    expect(texts()).toEqual([]);
    receive(message('1', 'Your order has shipped.'));
    expect(texts()).toEqual(['Agent: Your order has shipped.']);
  });

  it('names other participants by default', () => {
    const { receive, texts } = renderAnnouncements();
    receive(message('1', 'Hello.', { isAgent: false, name: 'Ava' }));
    expect(texts()).toEqual(['Ava: Hello.']);
  });

  it('uses a custom announcement', () => {
    const { receive, texts } = renderAnnouncements({
      messageAnnouncement: (text) => `Support says ${text}`,
    });
    receive(message('1', 'Hello.'));
    expect(texts()).toEqual(['Support says Hello.']);
  });
});

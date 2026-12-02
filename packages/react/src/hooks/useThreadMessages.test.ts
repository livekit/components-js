import * as React from 'react';
import { describe, test, expect, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { ReceivedChatMessage } from '@livekit/components-core';

import { useThreadMessageStore } from './useThreadMessageStore';
import { useThreadMessages } from './useThreadMessages';
import type { UseThreadReturn } from './useThread';

function agentReply(id: string, message: string): ReceivedChatMessage {
  return {
    id,
    timestamp: Date.now(),
    message,
    origin: 'agent',
    role: 'assistant',
  };
}

/** A fake TextTransport whose requestMessageStream yields a single agent reply. */
function makeFakeTextTransport(reply: ReceivedChatMessage) {
  return {
    requestMessageStream: vi.fn(async function* () {
      yield { kind: 'message', message: reply };
    }),
    disconnect: vi.fn(async () => {}),
  };
}

/** Build a thread-shaped object backed by a real message store (so reads/writes are exercised) and a
 * real text-agent-state so send()'s idle → task-submitted → task-working → idle transitions are observable. */
function useFakeThread(textTransport: unknown): UseThreadReturn {
  const messageStore = useThreadMessageStore();
  const [textAgentState, setTextAgentState] = React.useState<
    'idle' | 'task-submitted' | 'task-working' | 'task-input-required'
  >('idle');
  const [textAgentFailureReason, setTextAgentFailureReason] = React.useState<string | null>(null);
  return {
    status: 'ready',
    threadId: null,
    textTransport,
    internal: {
      emitter: {},
      tokenSource: {},
      tokenSourceFetch: async () => ({ serverUrl: '', participantToken: '' }),
      messageStore,
      room: {},
      activeCall: null,
      registerCall: () => {},
      registerHistorySubscriber: () => () => {},
      textAgentState,
      setTextAgentState,
      textAgentFailureReason,
      setTextAgentFailureReason,
      // History fetching is covered in useThreadMessages.history.test.ts; keep it off here.
      history: {
        status: 'disabled',
        olderCursor: null,
        error: null,
        loadOlder: async () => {},
        refresh: async () => {},
        onThreadStarted: () => {},
      },
    },
  } as unknown as UseThreadReturn;
}

describe('useThreadMessages', () => {
  test('reads the thread store and sends via the transport', async () => {
    const reply = agentReply('agent-1', 'hi there');
    const tt = makeFakeTextTransport(reply);

    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return useThreadMessages(thread);
    });

    expect(result.current.messages).toEqual([]);

    await act(async () => {
      await result.current.send('hello');
    });

    // The user's message is upserted immediately.
    const userMessages = result.current.messages.filter((m) => m.origin === 'user');
    expect(userMessages).toHaveLength(1);
    expect((userMessages[0] as ReceivedChatMessage).message).toBe('hello');
    expect(tt.requestMessageStream).toHaveBeenCalledWith('hello', { signal: undefined });

    // The streamed agent reply is upserted from the fire-and-forget consumer.
    await waitFor(() => {
      expect(result.current.messages.map((m) => m.id)).toContain('agent-1');
    });
  });

  test('send() drives the thread text-agent state: task-submitted → task-working → idle', async () => {
    // A gated transport: `submitted` streams immediately, then the stream blocks before the `working`
    // task state and before completing, so each transition can be observed deterministically.
    let releaseWorking!: () => void;
    const workingGate = new Promise<void>((resolve) => {
      releaseWorking = resolve;
    });
    let releaseEnd!: () => void;
    const endGate = new Promise<void>((resolve) => {
      releaseEnd = resolve;
    });
    const tt = {
      requestMessageStream: vi.fn(async function* () {
        yield { kind: 'taskState', state: 'submitted' };
        await workingGate;
        yield { kind: 'taskState', state: 'working' };
        await endGate;
        yield { kind: 'taskState', state: 'completed' };
      }),
      disconnect: vi.fn(async () => {}),
    };

    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      const messages = useThreadMessages(thread);
      return { thread, messages };
    });

    expect(result.current.thread.internal.textAgentState).toBe('idle');

    // The agent accepts the turn → task-submitted (the gated `working` yield hasn't fired yet).
    await act(async () => {
      await result.current.messages.send('hi');
    });
    await waitFor(() =>
      expect(result.current.thread.internal.textAgentState).toBe('task-submitted'),
    );

    // The agent reports it is working on the turn → task-working.
    await act(async () => {
      releaseWorking();
    });
    await waitFor(() => expect(result.current.thread.internal.textAgentState).toBe('task-working'));

    // The task completes → idle.
    await act(async () => {
      releaseEnd();
    });
    await waitFor(() => expect(result.current.thread.internal.textAgentState).toBe('idle'));
  });

  test('a failed task state surfaces as a text failure reason (and settles to idle)', async () => {
    const tt = {
      requestMessageStream: vi.fn(async function* () {
        yield { kind: 'taskState', state: 'failed' };
      }),
      disconnect: vi.fn(async () => {}),
    };

    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      const messages = useThreadMessages(thread);
      return { thread, messages };
    });

    await act(async () => {
      await result.current.messages.send('hi');
    });

    await waitFor(() =>
      expect(result.current.thread.internal.textAgentFailureReason).not.toBeNull(),
    );
    expect(result.current.thread.internal.textAgentState).toBe('idle');
  });

  test('an input-required task state settles the turn to task-input-required', async () => {
    const tt = {
      requestMessageStream: vi.fn(async function* () {
        yield { kind: 'message', message: agentReply('q-1', 'what is your name?') };
        yield { kind: 'taskState', state: 'input-required' };
      }),
      disconnect: vi.fn(async () => {}),
    };

    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      const messages = useThreadMessages(thread);
      return { thread, messages };
    });

    await act(async () => {
      await result.current.messages.send('hi');
    });

    await waitFor(() =>
      expect(result.current.thread.internal.textAgentState).toBe('task-input-required'),
    );
    expect(result.current.thread.internal.textAgentFailureReason).toBeNull();
  });

  test('an auth-required task state is not surfaced as a state (it settles to idle)', async () => {
    // auth-required is handled out-of-band: send() logs a warning and leaves the state alone, so the
    // turn settles like any non-paused turn rather than getting stuck in a state the app can't act on.
    const tt = {
      requestMessageStream: vi.fn(async function* () {
        yield { kind: 'taskState', state: 'submitted' };
        yield { kind: 'taskState', state: 'auth-required' };
      }),
      disconnect: vi.fn(async () => {}),
    };

    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      const messages = useThreadMessages(thread);
      return { thread, messages };
    });

    await act(async () => {
      await result.current.messages.send('hi');
    });

    // Settles to idle (not a paused auth state), with no failure recorded.
    await waitFor(() => expect(result.current.thread.internal.textAgentState).toBe('idle'));
    expect(result.current.thread.internal.textAgentFailureReason).toBeNull();
  });
});

describe('useThreadMessages send queue', () => {
  /**
   * A transport whose every turn streams `submitted`, then blocks until its `release()` is called, then
   * streams `completed`. `posts` records each `requestMessageStream` call in order, so a test can assert
   * exactly when (and whether) each message was actually sent.
   */
  function gatedTransport() {
    const posts: Array<{ message: string; release: () => void }> = [];
    const requestMessageStream = vi.fn(async (message: string) => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      posts.push({ message, release });
      return (async function* () {
        yield { kind: 'taskState', state: 'submitted' };
        await gate;
        yield { kind: 'taskState', state: 'completed' };
      })();
    });
    return { tt: { requestMessageStream, disconnect: vi.fn(async () => {}) }, posts };
  }

  test('a send during an in-flight send is queued and sent only after the first turn completes', async () => {
    const { tt, posts } = gatedTransport();
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return useThreadMessages(thread);
    });

    // The first send goes out immediately and resolves once its POST returns; its turn keeps streaming.
    await act(async () => {
      await result.current.send('A');
    });
    expect(posts.map((p) => p.message)).toEqual(['A']);
    expect(result.current.isSending).toBe(true);

    // A second send while the first turn is in flight is queued — NOT sent in parallel.
    let secondPromise!: Promise<ReceivedChatMessage>;
    act(() => {
      secondPromise = result.current.send('B');
    });
    await waitFor(() => expect(result.current.queuedSends.map((q) => q.message)).toEqual(['B']));
    expect(posts.map((p) => p.message)).toEqual(['A']); // B has not been sent

    // Completing the first turn drains the queue: B is sent, and leaves the queue as it starts.
    await act(async () => {
      posts[0].release();
    });
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['A', 'B']));
    expect(result.current.queuedSends).toEqual([]);

    // The queued send's promise resolves with its user message.
    const secondResult = await secondPromise;
    expect(secondResult.message).toBe('B');

    // Finishing B's turn drains the queue fully → isSending goes false.
    await act(async () => {
      posts[1].release();
    });
    await waitFor(() => expect(result.current.isSending).toBe(false));

    // Both user messages are in the transcript, in order.
    const userMessages = result.current.messages
      .filter((m) => m.origin === 'user')
      .map((m) => (m as ReceivedChatMessage).message);
    expect(userMessages).toEqual(['A', 'B']);
  });

  test('discardQueuedSend drops a queued send and rejects its promise (and it is never sent)', async () => {
    const { tt, posts } = gatedTransport();
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return useThreadMessages(thread);
    });

    await act(async () => {
      await result.current.send('A');
    });

    let queuedPromise!: Promise<ReceivedChatMessage>;
    act(() => {
      queuedPromise = result.current.send('B');
    });
    await waitFor(() => expect(result.current.queuedSends).toHaveLength(1));
    const id = result.current.queuedSends[0].id;

    // Attach the rejection expectation before discarding, so the rejection is handled.
    const rejection = expect(queuedPromise).rejects.toThrow(/discarded/);
    act(() => {
      result.current.discardQueuedSend(id);
    });
    await rejection;
    expect(result.current.queuedSends).toEqual([]);
    expect(posts.map((p) => p.message)).toEqual(['A']); // B was never sent

    // Release the first turn so the pipeline settles.
    await act(async () => {
      posts[0].release();
    });
    await waitFor(() => expect(result.current.isSending).toBe(false));
  });
});

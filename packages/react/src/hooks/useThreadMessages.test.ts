import * as React from 'react';
import { describe, test, expect, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { ThreadMessage, ThreadTextMessage } from '../thread-client/thread-message';

import { useThreadMessageStore } from './useThreadMessageStore';
import { useThreadSendQueue } from './useThreadSendQueue';
import { useThreadMessages } from './useThreadMessages';
import { threadOperationLock } from './useThreadList';
import type { UseThreadReturn } from './useThread';

function agentReply(id: string, text: string): ThreadTextMessage {
  return {
    type: 'text',
    id,
    timestamp: Date.now(),
    text,
    role: 'assistant',
    modality: 'text',
    status: 'complete',
  };
}

/** A fake A2A transport whose requestMessageStream yields a single agent reply. */
function makeFakeTextTransport(reply: ThreadTextMessage) {
  return {
    requestMessageStream: vi.fn(async function* () {
      yield { kind: 'message', message: reply };
    }),
    disconnect: vi.fn(async () => {}),
  };
}

/** Build a thread-shaped object backed by a real message store (so reads/writes are exercised) and a
 * real text-agent-state so send()'s idle → task-submitted → task-working → idle transitions are observable. */
function useFakeThread(
  textTransport: unknown,
  threadActionController?: AbortController,
): UseThreadReturn {
  const messageStore = useThreadMessageStore();
  const sendQueue = useThreadSendQueue();
  const fallbackControllerRef = React.useRef(new AbortController());
  const actionController = threadActionController ?? fallbackControllerRef.current;
  const [textAgentState, setTextAgentState] = React.useState<
    'idle' | 'task-submitted' | 'task-working' | 'task-input-required'
  >('idle');
  const [textAgentFailureReason, setTextAgentFailureReason] = React.useState<string | null>(null);
  const [textAgentTaskStatus, setTextAgentTaskStatus] = React.useState<string | null>(null);
  return {
    status: 'ready',
    threadId: null,
    a2aTransport: textTransport,
    internal: {
      emitter: {},
      tokenSource: {},
      getTransport: async () => textTransport,
      messageStore,
      sendQueue,
      registerHistoryConsumer: () => {},
      unregisterHistoryConsumer: () => {},
      hasHistoryConsumer: false,
      getThreadActionSignal: () => actionController.signal,
      textAgentState,
      setTextAgentState,
      textAgentTaskStatus,
      setTextAgentTaskStatus,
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

/**
 * Whether a send holds the write side of the thread operation lock: a reader can't get in right away.
 * A probe that has to wait is released as soon as it gets in.
 */
async function writerHoldsLock(): Promise<boolean> {
  let acquired = false;
  const reading = threadOperationLock.lockRead().then((unlock) => {
    acquired = true;
    return unlock;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  void reading.then((unlock) => unlock());
  return !acquired;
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
    const userMessages = result.current.messages.filter((m) => m.role === 'user');
    expect(userMessages).toHaveLength(1);
    expect((userMessages[0] as ThreadTextMessage).text).toBe('hello');
    // send() ties the request to the thread's action signal (combined with the caller's, if any), so
    // the transport always receives a signal now.
    expect(tt.requestMessageStream).toHaveBeenCalledWith('hello', {
      signal: expect.any(AbortSignal),
    });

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

    // Fire the send. It now resolves only when the whole turn completes, so don't await it here —
    // observe the state transitions as the gates are released.
    let sent!: Promise<ThreadMessage>;
    act(() => {
      sent = result.current.messages.send('hi');
    });
    await waitFor(() =>
      expect(result.current.thread.internal.textAgentState).toBe('task-submitted'),
    );

    // The agent reports it is working on the turn → task-working.
    await act(async () => {
      releaseWorking();
    });
    await waitFor(() => expect(result.current.thread.internal.textAgentState).toBe('task-working'));

    // The task completes → idle, and the send resolves with the user message.
    await act(async () => {
      releaseEnd();
    });
    await waitFor(() => expect(result.current.thread.internal.textAgentState).toBe('idle'));
    expect(((await sent) as ThreadTextMessage).text).toBe('hi');
  });

  test('a failed task state rejects the send and surfaces a text failure reason', async () => {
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

    // A failed turn now rejects send(), and surfaces the failure reason for useAgent.
    await act(async () => {
      await expect(result.current.messages.send('hi')).rejects.toMatchObject({
        name: 'ThreadMessageSendError',
        reasonName: 'Failed',
      });
    });
    await waitFor(() =>
      expect(result.current.thread.internal.textAgentFailureReason).not.toBeNull(),
    );
    expect(result.current.thread.internal.textAgentState).toBe('idle');
  });

  test('a failed turn surfaces the agent reason on the error', async () => {
    const tt = {
      requestMessageStream: vi.fn(async function* () {
        yield {
          kind: 'taskState',
          state: 'failed',
          failure: { message: 'The thread has expired.' },
        };
      }),
      disconnect: vi.fn(async () => {}),
    };

    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      const messages = useThreadMessages(thread);
      return { thread, messages };
    });

    await act(async () => {
      await expect(result.current.messages.send('hi')).rejects.toMatchObject({
        name: 'ThreadMessageSendError',
        reasonName: 'Failed',
        message: 'The thread has expired.',
        cause: { message: 'The thread has expired.' },
      });
    });
    await waitFor(() =>
      expect(result.current.thread.internal.textAgentFailureReason).toBe('The thread has expired.'),
    );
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
   * A transport whose every turn streams `submitted`, blocks until its `release()` is called, then
   * streams `completed`. It honors an abort signal: if the signal aborts while the turn is blocked, the
   * turn throws `AbortError`. `posts` records each `requestMessageStream` call in order, so a test can
   * assert exactly when (and whether) each message was actually sent.
   */
  function gatedTransport() {
    const posts: Array<{ message: string; release: () => void; signal?: AbortSignal }> = [];
    const requestMessageStream = vi.fn(async (message: string, opts?: { signal?: AbortSignal }) => {
      const signal = opts?.signal;
      let release!: () => void;
      const gate = new Promise<void>((resolve, reject) => {
        release = resolve;
        const abort = () => reject(new DOMException('aborted', 'AbortError'));
        if (signal?.aborted) {
          abort();
        } else {
          signal?.addEventListener('abort', abort);
        }
      });
      posts.push({ message, release, signal });
      return (async function* () {
        yield { kind: 'taskState', state: 'submitted' };
        await gate;
        yield { kind: 'taskState', state: 'completed' };
      })();
    });
    return { tt: { requestMessageStream, disconnect: vi.fn(async () => {}) }, posts };
  }

  test('every useThreadMessages of a thread shares one send queue', async () => {
    const { tt, posts } = gatedTransport();
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return { a: useThreadMessages(thread), b: useThreadMessages(thread) };
    });

    let first!: Promise<ThreadMessage>;
    act(() => {
      first = result.current.a.send('A');
    });
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['A']));
    // Both consumers see the send in progress...
    expect(result.current.a.isSending).toBe(true);
    expect(result.current.b.isSending).toBe(true);

    // ...so a send from the other one is queued behind it, not sent in parallel.
    let second!: Promise<ThreadMessage>;
    act(() => {
      second = result.current.b.send('B');
    });
    await waitFor(() => expect(result.current.b.queuedSends.map((q) => q.message)).toEqual(['B']));
    expect(posts.map((p) => p.message)).toEqual(['A']);

    await act(async () => {
      posts[0].release();
    });
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['A', 'B']));
    await act(async () => {
      posts[1].release();
    });
    expect(((await first) as ThreadTextMessage).text).toBe('A');
    expect(((await second) as ThreadTextMessage).text).toBe('B');
    await waitFor(() => expect(result.current.a.isSending).toBe(false));
    expect(result.current.b.isSending).toBe(false);
  });

  test('a send during an in-flight send is queued and sent only after the first turn completes', async () => {
    const { tt, posts } = gatedTransport();
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return useThreadMessages(thread);
    });

    // Fire the first send; its turn is gated, so it stays in flight. send() now resolves only on turn
    // completion, so don't await it here.
    let aPromise!: Promise<ThreadMessage>;
    act(() => {
      aPromise = result.current.send('A');
    });
    await waitFor(() => expect(result.current.isSending).toBe(true));
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['A']));

    // A second send while the first turn is in flight is queued — NOT sent in parallel.
    let bPromise!: Promise<ThreadMessage>;
    act(() => {
      bPromise = result.current.send('B');
    });
    await waitFor(() => expect(result.current.queuedSends.map((q) => q.message)).toEqual(['B']));
    expect(posts.map((p) => p.message)).toEqual(['A']); // B has not been sent

    // Completing A's turn drains the queue: B is sent, and leaves the queue as it starts.
    await act(async () => {
      posts[0].release();
    });
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['A', 'B']));
    expect(result.current.queuedSends).toEqual([]);
    expect(((await aPromise) as ThreadTextMessage).text).toBe('A');

    // Completing B's turn resolves it and drains the pipeline → isSending goes false.
    await act(async () => {
      posts[1].release();
    });
    expect(((await bPromise) as ThreadTextMessage).text).toBe('B');
    await waitFor(() => expect(result.current.isSending).toBe(false));

    // Both user messages are in the transcript, in order.
    const userMessages = result.current.messages
      .filter((m) => m.role === 'user')
      .map((m) => (m as ThreadTextMessage).text);
    expect(userMessages).toEqual(['A', 'B']);
  });

  test('discardQueuedSend drops a queued send and rejects its promise (and it is never sent)', async () => {
    const { tt, posts } = gatedTransport();
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return useThreadMessages(thread);
    });

    let aPromise!: Promise<ThreadMessage>;
    act(() => {
      aPromise = result.current.send('A');
    });
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['A']));

    let bPromise!: Promise<ThreadMessage>;
    act(() => {
      bPromise = result.current.send('B');
    });
    await waitFor(() => expect(result.current.queuedSends).toHaveLength(1));
    const id = result.current.queuedSends[0].id;

    // Attach the rejection expectation before discarding, so the rejection is handled.
    const rejection = expect(bPromise).rejects.toMatchObject({
      name: 'ThreadMessageSendError',
      reasonName: 'Discarded',
    });
    act(() => {
      result.current.discardQueuedSend(id);
    });
    await rejection;
    expect(result.current.queuedSends).toEqual([]);
    expect(posts.map((p) => p.message)).toEqual(['A']); // B was never sent

    // Release A so the pipeline settles.
    await act(async () => {
      posts[0].release();
    });
    await aPromise;
    await waitFor(() => expect(result.current.isSending).toBe(false));
  });

  test('aborting an in-flight send rejects it and lets the next queued send proceed', async () => {
    const { tt, posts } = gatedTransport();
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return useThreadMessages(thread);
    });

    const controllerA = new AbortController();
    let aPromise!: Promise<ThreadMessage>;
    act(() => {
      aPromise = result.current.send('A', { signal: controllerA.signal });
    });
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['A']));

    // Queue B behind the in-flight A.
    let bPromise!: Promise<ThreadMessage>;
    act(() => {
      bPromise = result.current.send('B');
    });
    await waitFor(() => expect(result.current.queuedSends.map((q) => q.message)).toEqual(['B']));

    // Abort A → it rejects, and the queue advances to B (which is now sent).
    const aRejection = expect(aPromise).rejects.toMatchObject({
      name: 'ThreadMessageSendError',
      reasonName: 'Canceled',
    });
    await act(async () => {
      controllerA.abort(new Error('user canceled'));
    });
    await aRejection;
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['A', 'B']));

    await act(async () => {
      posts[1].release();
    });
    expect(((await bPromise) as ThreadTextMessage).text).toBe('B');
  });

  test('aborting a still-queued send drops it and advances to the next (it is never sent)', async () => {
    const { tt, posts } = gatedTransport();
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return useThreadMessages(thread);
    });

    // A occupies the pipeline (gated).
    let aPromise!: Promise<ThreadMessage>;
    act(() => {
      aPromise = result.current.send('A');
    });
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['A']));

    // Queue B (with a signal), then C (without).
    const controllerB = new AbortController();
    let bPromise!: Promise<ThreadMessage>;
    let cPromise!: Promise<ThreadMessage>;
    act(() => {
      bPromise = result.current.send('B', { signal: controllerB.signal });
    });
    act(() => {
      cPromise = result.current.send('C');
    });
    await waitFor(() =>
      expect(result.current.queuedSends.map((q) => q.message)).toEqual(['B', 'C']),
    );

    // Abort B while it is still queued → B is dropped and rejects; the queue keeps C.
    const bRejection = expect(bPromise).rejects.toMatchObject({
      name: 'ThreadMessageSendError',
      reasonName: 'Canceled',
    });
    act(() => {
      controllerB.abort();
    });
    await bRejection;
    await waitFor(() => expect(result.current.queuedSends.map((q) => q.message)).toEqual(['C']));

    // Finishing A drains to C — B is skipped entirely.
    await act(async () => {
      posts[0].release();
    });
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['A', 'C']));
    expect(((await aPromise) as ThreadTextMessage).text).toBe('A');

    await act(async () => {
      posts[1].release();
    });
    expect(((await cPromise) as ThreadTextMessage).text).toBe('C');
  });

  /** A transport whose turn blocks at `beforeState` (no task state yet) or after SUBMITTED, until the
   * signal aborts (then the turn throws AbortError). Lets a test cancel before vs. after acceptance. */
  function cancelableTransport({ accepted }: { accepted: boolean }) {
    return {
      requestMessageStream: vi.fn(async (_message: string, opts?: { signal?: AbortSignal }) => {
        const signal = opts?.signal;
        const gate = new Promise<void>((resolve, reject) => {
          const abort = () => reject(new DOMException('aborted', 'AbortError'));
          if (signal?.aborted) {
            abort();
          } else {
            signal?.addEventListener('abort', abort);
          }
        });
        return (async function* () {
          if (accepted) {
            // The agent accepts the turn (SUBMITTED) and starts answering before we block.
            yield { kind: 'taskState', state: 'submitted' };
            yield { kind: 'message', message: agentReply('partial', 'thinking…') };
          }
          await gate; // blocks until aborted (if !accepted, no task state was ever emitted)
          yield { kind: 'taskState', state: 'completed' };
        })();
      }),
      disconnect: vi.fn(async () => {}),
    };
  }

  test('canceling before the agent accepts the turn removes the message (transcript identical)', async () => {
    const tt = cancelableTransport({ accepted: false });
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return useThreadMessages(thread);
    });

    expect(result.current.messages).toEqual([]);

    const controller = new AbortController();
    let sendPromise!: Promise<ThreadMessage>;
    act(() => {
      sendPromise = result.current.send('hi', { signal: controller.signal });
    });
    // The user message shows while the (not-yet-accepted) turn is in flight.
    await waitFor(() =>
      expect(result.current.messages.map((m) => (m as ThreadTextMessage).text)).toEqual(['hi']),
    );

    // Cancel before any task state → the message is rolled back, transcript is empty again.
    const rejection = expect(sendPromise).rejects.toMatchObject({
      name: 'ThreadMessageSendError',
      reasonName: 'Canceled',
    });
    await act(async () => {
      controller.abort();
    });
    await rejection;
    await waitFor(() => expect(result.current.messages).toEqual([]));
  });

  test('canceling after the agent accepts the turn keeps the message (agent has it in history)', async () => {
    const tt = cancelableTransport({ accepted: true });
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return useThreadMessages(thread);
    });

    const controller = new AbortController();
    let sendPromise!: Promise<ThreadMessage>;
    act(() => {
      sendPromise = result.current.send('hi', { signal: controller.signal });
    });
    // The agent accepted the turn (SUBMITTED) and streamed a partial reply.
    await waitFor(() =>
      expect(result.current.messages.map((m) => (m as ThreadTextMessage).text)).toEqual([
        'hi',
        'thinking…',
      ]),
    );

    // Cancel after acceptance → the send rejects, but the message stays (a tasks/cancel was needed, so
    // the agent logged the turn in its own history).
    const rejection = expect(sendPromise).rejects.toMatchObject({
      name: 'ThreadMessageSendError',
      reasonName: 'Canceled',
    });
    await act(async () => {
      controller.abort();
    });
    await rejection;
    await waitFor(() =>
      expect(result.current.messages.map((m) => (m as ThreadTextMessage).text)).toEqual([
        'hi',
        'thinking…',
      ]),
    );
  });

  test('a send is tied to the thread action signal (aborting it — a thread switch — cancels the send)', async () => {
    const { tt, posts } = gatedTransport();
    // The thread's action signal; useThread aborts this on a thread switch.
    const threadController = new AbortController();
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt, threadController);
      return useThreadMessages(thread);
    });

    let sendPromise!: Promise<ThreadMessage>;
    act(() => {
      sendPromise = result.current.send('hi');
    });
    await waitFor(() => expect(posts.map((p) => p.message)).toEqual(['hi']));

    // Aborting the thread action signal (as a thread switch would) cancels the in-flight send.
    const rejection = expect(sendPromise).rejects.toMatchObject({
      name: 'ThreadMessageSendError',
      reasonName: 'ThreadSwitched',
    });
    await act(async () => {
      threadController.abort(new Error('The thread was switched.'));
    });
    await rejection;
    await waitFor(() => expect(result.current.isSending).toBe(false));
  });
});

describe('useThreadMessages cancel reporting', () => {
  const hasText = (messages: Array<ThreadMessage>, text: string) =>
    messages.some((m) => 'text' in m && m.text === text);

  /** A turn that streams `submitted` (so the agent has accepted it), then blocks until aborted. */
  function acceptedThenGatedTransport() {
    const requestMessageStream = vi.fn(
      async (_message: string, opts?: { signal?: AbortSignal }) => {
        const signal = opts?.signal;
        const gate = new Promise<void>((_, reject) => {
          const abort = () => reject(new DOMException('aborted', 'AbortError'));
          if (signal?.aborted) abort();
          else signal?.addEventListener('abort', abort);
        });
        return (async function* () {
          yield { kind: 'taskState', state: 'submitted' };
          await gate;
        })();
      },
    );
    return { requestMessageStream, disconnect: vi.fn(async () => {}) };
  }

  /** A turn that yields no task state at all until aborted (the agent never accepted it). */
  function neverAcceptedTransport() {
    const requestMessageStream = vi.fn(
      async (_message: string, opts?: { signal?: AbortSignal }) => {
        const signal = opts?.signal;
        const gate = new Promise<void>((_, reject) => {
          const abort = () => reject(new DOMException('aborted', 'AbortError'));
          if (signal?.aborted) abort();
          else signal?.addEventListener('abort', abort);
        });
        return (async function* () {
          await gate;
          yield { kind: 'taskState', state: 'completed' };
        })();
      },
    );
    return { requestMessageStream, disconnect: vi.fn(async () => {}) };
  }

  test('a canceled send reports accepted:true and keeps the turn once the agent accepted it', async () => {
    const tt = acceptedThenGatedTransport();
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return { thread, messages: useThreadMessages(thread) };
    });

    const controller = new AbortController();
    let p!: Promise<ThreadMessage>;
    act(() => {
      p = result.current.messages.send('A', { signal: controller.signal });
    });
    // Wait until the `submitted` state is processed — the agent has accepted the turn.
    await waitFor(() =>
      expect(result.current.thread.internal.textAgentState).toBe('task-submitted'),
    );
    expect(hasText(result.current.messages.messages, 'A')).toBe(true);

    const rejection = expect(p).rejects.toMatchObject({
      name: 'ThreadMessageSendError',
      reasonName: 'Canceled',
      accepted: true,
    });
    await act(async () => {
      controller.abort(new Error('user canceled'));
    });
    await rejection;
    // Accepted → the turn is kept (consistent with the agent's own history).
    expect(hasText(result.current.messages.messages, 'A')).toBe(true);
  });

  test('a canceled send reports accepted:false and rolls the turn back when the agent never accepted it', async () => {
    const tt = neverAcceptedTransport();
    const { result } = renderHook(() => {
      const thread = useFakeThread(tt);
      return useThreadMessages(thread);
    });

    const controller = new AbortController();
    let p!: Promise<ThreadMessage>;
    act(() => {
      p = result.current.send('A', { signal: controller.signal });
    });
    // The optimistic user message is in the store while the turn is in flight.
    await waitFor(() => expect(hasText(result.current.messages, 'A')).toBe(true));

    const rejection = expect(p).rejects.toMatchObject({
      name: 'ThreadMessageSendError',
      reasonName: 'Canceled',
      accepted: false,
    });
    await act(async () => {
      controller.abort(new Error('user canceled'));
    });
    await rejection;
    // Never accepted → the turn is rolled back, leaving the transcript as it was.
    expect(hasText(result.current.messages, 'A')).toBe(false);
  });
});

describe('useThreadMessages thread operation lock', () => {
  test("a send holds the thread operation lock until the agent's first frame", async () => {
    let sendFirstFrame!: () => void;
    const firstFrame = new Promise<void>((resolve) => (sendFirstFrame = resolve));
    let finishTurn!: () => void;
    const turnDone = new Promise<void>((resolve) => (finishTurn = resolve));
    const tt = {
      requestMessageStream: vi.fn(async () =>
        (async function* () {
          await firstFrame;
          yield { kind: 'taskState', state: 'submitted' };
          await turnDone;
          yield { kind: 'taskState', state: 'completed' };
        })(),
      ),
      disconnect: vi.fn(async () => {}),
    };
    const { result } = renderHook(() => useThreadMessages(useFakeThread(tt)));

    let sent!: Promise<unknown>;
    act(() => {
      sent = result.current.send('hello');
    });
    await waitFor(() => expect(tt.requestMessageStream).toHaveBeenCalled());
    // The agent hasn't accepted the turn (or named a new thread) yet.
    expect(await writerHoldsLock()).toBe(true);

    // Released on the first frame, while the rest of the response is still streaming.
    sendFirstFrame();
    await waitFor(async () => expect(await writerHoldsLock()).toBe(false));

    finishTurn();
    await act(async () => {
      await sent;
    });
  });

  test('a send that fails before any frame releases the thread operation lock', async () => {
    const tt = {
      requestMessageStream: vi.fn(async () => {
        throw new Error('network down');
      }),
      disconnect: vi.fn(async () => {}),
    };
    const { result } = renderHook(() => useThreadMessages(useFakeThread(tt)));

    await act(async () => {
      await expect(result.current.send('hello')).rejects.toThrow('network down');
    });
    expect(await writerHoldsLock()).toBe(false);
  });
});

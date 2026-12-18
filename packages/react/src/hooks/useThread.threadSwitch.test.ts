import * as React from 'react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

import { useThread, ThreadEvent } from './useThread';
import { useThreadMessages } from './useThreadMessages';
import { useEvents } from './useEvents';
import { TokenSource } from 'livekit-client';
import { echoThreadSource, fakeToken } from './test-utils';
import { A2ATransport } from '../a2a-transport/A2ATransport';

// TEMPORARY CI DIAGNOSTICS — remove once the thread-switch flake is understood.
let dbgOn = false;
const dbgStart = Date.now();
const dbg = (...args: Array<unknown>) => {
  if (dbgOn) {
    process.stderr.write(
      `[DBG +${Date.now() - dbgStart}ms] ${args
        .map((a) =>
          typeof a === 'string'
            ? a
            : JSON.stringify(a, (_k, v) => (v instanceof Error ? `${v.name}: ${v.message}` : v)),
        )
        .join(' ')}\n`,
    );
  }
};
let dbgNextTransportId = 1;
const dbgIds = new WeakMap<object, number>();
const dbgId = (t: object) => {
  if (!dbgIds.has(t)) {
    dbgIds.set(t, dbgNextTransportId++);
  }
  return dbgIds.get(t);
};
const origCancelTask = A2ATransport.prototype.cancelTask;
A2ATransport.prototype.cancelTask = function (this: A2ATransport, ...args) {
  dbg('cancelTask called', { transport: dbgId(this), args: JSON.stringify(args) });
  return origCancelTask.apply(this, args);
};
const origDisconnect = A2ATransport.prototype.disconnect;
A2ATransport.prototype.disconnect = function (this: A2ATransport) {
  dbg('disconnect called', {
    transport: dbgId(this),
    stack: new Error().stack?.split('\n').slice(1, 6).join(' | '),
  });
  return origDisconnect.apply(this);
};
const origRequest = A2ATransport.prototype.requestMessageStream;
A2ATransport.prototype.requestMessageStream = function (this: A2ATransport, text, options = {}) {
  const signal = options.signal;
  dbg('requestMessageStream', {
    transport: dbgId(this),
    text,
    threadId: this.threadId,
    signalAborted: signal?.aborted,
  });
  signal?.addEventListener('abort', () =>
    dbg('send signal aborted', { transport: dbgId(this), text, reason: String(signal.reason) }),
  );
  return origRequest.call(this, text, options);
};

/** One SSE frame of a `message/stream` response. */
const frame = (result: unknown) => `data: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result })}\n\n`;

/**
 * Stand in for the agent's A2A endpoint. Each `message/stream` opens a response stream the test
 * writes to with `push`/`end`; like a real fetch body, aborting the request errors it. `tasks/cancel`
 * requests are recorded. Anything else (history) is an empty thread.
 */
function mockAgent() {
  const encoder = new TextEncoder();
  const agent = {
    push: undefined as undefined | ((data: string) => void),
    end: undefined as undefined | (() => void),
    cancelledTasks: [] as Array<string>,
    /** Each `message/stream`: its text, its `contextId`, and the thread its token names. */
    sent: [] as Array<{ text: string; contextId?: string; tokenThreadId?: string }>,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: URL | string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      dbg('fetch', {
        url: String(_input),
        method: body?.method ?? init?.method ?? 'GET',
        params: JSON.stringify(body?.params ?? null),
      });
      if (body?.method === 'tasks/cancel') {
        agent.cancelledTasks.push(body.params.id);
        return new Response('{}', { status: 200 });
      }
      if (body?.method === 'message/stream') {
        const token = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '');
        const claims = token
          ? JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
          : {};
        agent.sent.push({
          text: body.params.message.parts[0].text,
          contextId: body.params.message.contextId,
          tokenThreadId: claims.roomConfig?.agents?.[0]?.threadId,
        });
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            agent.push = (data) => controller.enqueue(encoder.encode(data));
            agent.end = () => controller.close();
            init?.signal?.addEventListener('abort', () => {
              dbg('message/stream request aborted', { text: body.params.message.parts[0].text });
              controller.error(new DOMException('aborted', 'AbortError'));
            });
          },
        });
        return new Response(stream, { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], pageInfo: { nextCursor: '' } }), {
        status: 200,
      });
    }),
  );
  return agent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * A page that opens whichever thread it asks for, and — like an app showing a new conversation in
 * its thread list — asks for the thread a first message started as soon as it starts.
 */
function usePage(initialThreadId?: string) {
  const [threadId, setThreadId] = React.useState(initialThreadId);
  const source = React.useMemo(() => echoThreadSource(), []);
  const thread = useThread(source, { threadId, textEndpoint: 'chat' });
  useEvents(thread, ThreadEvent.ThreadStarted, (id: string) => setThreadId(id), []);
  return { thread, chat: useThreadMessages(thread), setThreadId };
}

describe('useThread thread switching', () => {
  test('asking for the thread a send just started does not cancel that send', async () => {
    const agent = mockAgent();
    const { result } = renderHook(() => usePage());
    await waitFor(() => expect(result.current.thread.status).toBe('ready'));

    let outcome = 'pending';
    act(() => {
      result.current.chat.send('hi').then(
        () => (outcome = 'resolved'),
        (err: Error) => (outcome = `rejected: ${err.message}`),
      );
    });
    await waitFor(() => expect(agent.push).toBeDefined());

    // The agent accepts the message on a new thread, which the page then asks for...
    await act(async () => {
      agent.push!(
        frame({
          task: { id: 'T1', contextId: 'AT_new', status: { state: 'TASK_STATE_SUBMITTED' } },
        }),
      );
    });
    await waitFor(() => expect(result.current.thread.threadId).toBe('AT_new'));

    // ...and the reply still arrives.
    await act(async () => {
      agent.push!(
        frame({
          artifactUpdate: {
            taskId: 'T1',
            contextId: 'AT_new',
            artifact: { artifactId: 'a1', name: 'answer', parts: [{ text: 'Hello' }] },
            append: false,
            lastChunk: true,
          },
        }),
      );
      agent.push!(
        frame({
          statusUpdate: {
            taskId: 'T1',
            contextId: 'AT_new',
            status: { state: 'TASK_STATE_COMPLETED' },
          },
        }),
      );
      agent.end!();
    });

    await waitFor(() => expect(outcome).toBe('resolved'));
    expect(agent.cancelledTasks).toEqual([]);
    expect(result.current.chat.messages.map((m) => ('text' in m ? m.text : null))).toEqual([
      'hi',
      'Hello',
    ]);
  });

  test('switching to another thread cancels the send in progress, and the ones queued behind it', async () => {
    dbgOn = true;
    const agent = mockAgent();
    const { result } = renderHook(() => usePage('AT_1'));
    await waitFor(() => expect(result.current.thread.threadId).toBe('AT_1'));
    dbg('mounted', { status: result.current.thread.status });

    let sending!: Promise<unknown>;
    let queued!: Promise<unknown>;
    act(() => {
      sending = result.current.chat.send('hi');
      queued = result.current.chat.send('and another thing');
    });
    const switched = { name: 'ThreadMessageSendError', reasonName: 'ThreadSwitched' };
    const sendingRejection = expect(sending).rejects.toMatchObject(switched);
    const queuedRejection = expect(queued).rejects.toMatchObject(switched);
    await waitFor(() => expect(agent.push).toBeDefined());
    await act(async () => {
      agent.push!(
        frame({ task: { id: 'T1', contextId: 'AT_1', status: { state: 'TASK_STATE_WORKING' } } }),
      );
    });
    // Wait until the transport has read the frame (it records the task id before it yields the task
    // state), so the switch below has a task to cancel. Otherwise this races the stream read.
    await waitFor(() => expect(result.current.thread.internal.textAgentState).toBe('task-working'));
    expect(result.current.chat.queuedSends.map((q) => q.message)).toEqual(['and another thing']);
    const current = result.current.thread.a2aTransport;
    dbg('before switch', {
      status: result.current.thread.status,
      transport: current ? dbgId(current) : null,
      textAgentState: result.current.thread.internal.textAgentState,
      isSending: result.current.chat.isSending,
      cancelledTasks: [...agent.cancelledTasks],
    });

    act(() => result.current.setThreadId('AT_2'));
    dbg('after switch act', { cancelledTasks: [...agent.cancelledTasks] });

    await sendingRejection.catch((err) => {
      dbg('sendingRejection mismatch', err);
      throw err;
    });
    await sending.catch((err: { reasonName?: string; message?: string; cause?: unknown }) =>
      dbg('sending rejected', {
        reasonName: err.reasonName,
        message: err.message,
        cause: String(err.cause),
      }),
    );
    await queuedRejection;
    dbg('end', { cancelledTasks: [...agent.cancelledTasks] });
    dbgOn = false;
    expect(agent.cancelledTasks).toEqual(['T1']);
    expect(result.current.chat.queuedSends).toEqual([]);
  });

  test('a send right after switching threads goes to the new thread', async () => {
    const agent = mockAgent();
    // Mints a token naming the requested thread; once `token.hold` is set, it waits for it first (as a real
    // token endpoint takes a round trip).
    const token = { hold: undefined as Promise<void> | undefined };
    const source = TokenSource.custom(async (options) => {
      await token.hold;
      return {
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: fakeToken({ threadId: options.threadId }),
      };
    });
    const { result, rerender } = renderHook(
      ({ threadId }: { threadId: string }) => {
        const thread = useThread(source, { threadId, textEndpoint: 'chat' });
        return { thread, chat: useThreadMessages(thread) };
      },
      { initialProps: { threadId: 'AT_B' } },
    );
    await waitFor(() => expect(result.current.thread.threadId).toBe('AT_B'));
    await waitFor(() => expect(result.current.thread.status).toBe('ready'));

    // Switch to C, and send before C's token has arrived.
    let release!: () => void;
    token.hold = new Promise((resolve) => (release = resolve));
    rerender({ threadId: 'AT_C' });
    act(() => {
      void result.current.chat.send('hi').catch(() => {});
    });
    await act(async () => release());

    await waitFor(() => expect(agent.sent).toHaveLength(1));
    expect(agent.sent[0]).toEqual({ text: 'hi', contextId: 'AT_C', tokenThreadId: 'AT_C' });
    // The message stays on screen once the thread has opened.
    await waitFor(() => expect(result.current.thread.status).toBe('ready'));
    expect(result.current.chat.messages.map((m) => ('text' in m ? m.text : null))).toEqual(['hi']);
  });
});

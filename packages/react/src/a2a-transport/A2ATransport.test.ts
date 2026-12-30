import { describe, test, expect, vi, afterEach } from 'vitest';
import { TokenSource } from 'livekit-client';

import {
  agentEndpointUrl,
  A2ATransport,
  A2ATransportError,
  A2ATransportErrorReason,
} from './A2ATransport';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Stub global fetch with one JSON response, recording the requested urls. */
function mockFetch(body: unknown) {
  const urls: Array<URL> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL | string) => {
      urls.push(new URL(input.toString()));
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  return urls;
}

describe('A2ATransport.loadThreadMessagesPage', () => {
  test('returns an empty page without a request when there is no thread yet', async () => {
    const urls = mockFetch({});
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
    );

    expect(await transport.loadThreadMessagesPage({ pageSize: 10 })).toEqual({
      messages: [],
      olderCursor: null,
    });
    expect(urls).toHaveLength(0);
  });

  test('reads the latest items page newest-first and returns it oldest-first', async () => {
    const urls = mockFetch({
      // Newest first, as sortOrder=desc returns them.
      items: [
        { item: { message: { id: 'b', role: 'ASSISTANT', content: [{ text: 'hello' }] } } },
        { item: { functionCall: { id: 'call', callId: 'c', name: 'lookup', arguments: '{}' } } },
        { item: { message: { id: 'a', role: 'USER', content: [{ text: 'hi' }] } } },
      ],
      pageInfo: { nextCursor: 'older', hasMore: true },
    });
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
      {
        threadId: 'AT_1',
      },
    );

    const page = await transport.loadThreadMessagesPage({ pageSize: 3, agent: 'dentist' });

    expect(page.messages.map((m) => m.id)).toEqual(['a', 'call', 'b']);
    expect(page.olderCursor).toBe('older');
    expect(urls[0].origin).toBe('https://beta-api.livekit.cloud');
    expect(urls[0].pathname).toBe('/v0/projects/p_/threads/AT_1/items');
    expect(Object.fromEntries(urls[0].searchParams)).toEqual({
      sortOrder: 'SORT_ORDER_DESC',
      'page.pageSize': '3',
      agent: 'dentist',
    });
  });

  test('passes the cursor through and honours a publicApiUrl override', async () => {
    const urls = mockFetch({ items: [], pageInfo: { nextCursor: '' } });
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
      {
        threadId: 'AT_1',
        publicApiUrl: 'http://localhost:8787',
      },
    );

    const page = await transport.loadThreadMessagesPage({ pageSize: 5, cursor: 'older' });

    expect(page).toEqual({ messages: [], olderCursor: null });
    expect(urls[0].origin).toBe('http://localhost:8787');
    expect(urls[0].searchParams.get('page.cursor')).toBe('older');
  });

  test('can be built directly from a server url and a token function (like ThreadClient)', async () => {
    const urls = mockFetch({ items: [], pageInfo: { nextCursor: '' } });
    const token = vi.fn(async () => 'tok');
    const transport = new A2ATransport('wss://my-app.livekit.cloud', token, { threadId: 'AT_1' });

    const page = await transport.loadThreadMessagesPage({ pageSize: 5 });

    expect(page).toEqual({ messages: [], olderCursor: null });
    // The token function was resolved lazily for the request, and the server url was used to build it.
    expect(token).toHaveBeenCalled();
    expect(urls[0].pathname).toBe('/v0/projects/p_/threads/AT_1/items');
  });
});

/** Stub global fetch with an SSE body streaming each frame as its own `data:` event. Each frame is
 * wrapped in the JSON-RPC envelope the transport unwraps (`{ jsonrpc, id, result }`). */
function mockSseStream(frames: Array<unknown>) {
  const encoder = new TextEncoder();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const frame of frames) {
            const envelope = { jsonrpc: '2.0', id: 1, result: frame };
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(envelope)}\n\n`));
          }
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    }),
  );
}

/** Drain a text turn into its emitted items. */
async function collectTurn(stream: AsyncGenerator<import('./A2ATransport').TextTurnStreamItem>) {
  const messages: Array<{ id: string; message: string }> = [];
  const states: Array<string> = [];
  const taskStatuses: Array<string> = [];
  for await (const item of stream) {
    if (item.kind === 'message') {
      messages.push({
        id: item.message.id,
        message: item.message.type === 'text' ? item.message.text : '',
      });
    } else if (item.kind === 'taskStatus') {
      taskStatuses.push(item.text);
    } else {
      states.push(item.state);
    }
  }
  return { messages, states, taskStatuses };
}

describe('A2ATransport.requestMessageStream', () => {
  test('collapses the streamed artifact and the terminal status echo into one bubble', async () => {
    // The LiveKit agent streams the answer as artifact chunks, then repeats the identical text once
    // more as the completed turn's status message (same taskId, a new messageId). That echo must not
    // appear as a second copy.
    mockSseStream([
      { artifactUpdate: artifact('AST_T', 'We', { append: true }) },
      { artifactUpdate: artifact('AST_T', "'re open.", { append: true, lastChunk: true }) },
      {
        statusUpdate: {
          taskId: 'AST_T',
          contextId: 'AT_1',
          status: {
            state: 'TASK_STATE_COMPLETED',
            message: {
              messageId: 'msg_T3',
              taskId: 'AST_T',
              role: 'ROLE_AGENT',
              parts: [{ text: "We're open." }],
            },
          },
        },
      },
    ]);
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
      {
        baseUrl: 'http://mock/agent',
        threadId: 'AT_1',
      },
    );

    const { messages, states } = await collectTurn(await transport.requestMessageStream('hi'));

    // Every message delta is the same, growing bubble — one id, no `msg_T3` echo.
    expect(new Set(messages.map((m) => m.id))).toEqual(new Set(['artifact:AST_T:art_1']));
    expect(messages.at(-1)).toEqual({ id: 'artifact:AST_T:art_1', message: "We're open." });
    expect(states).toContain('completed');
  });

  test('streams each artifact of a task as its own bubble, and drops an echo of either', async () => {
    mockSseStream([
      { artifactUpdate: artifact('AST_T', 'First', { append: true, artifactId: 'art_1' }) },
      { artifactUpdate: artifact('AST_T', 'Second', { append: true, artifactId: 'art_2' }) },
      {
        artifactUpdate: artifact('AST_T', ' answer.', {
          append: true,
          lastChunk: true,
          artifactId: 'art_1',
        }),
      },
      {
        statusUpdate: {
          taskId: 'AST_T',
          contextId: 'AT_1',
          status: {
            state: 'TASK_STATE_COMPLETED',
            message: {
              messageId: 'msg_T3',
              role: 'ROLE_AGENT',
              parts: [{ text: 'First answer.' }],
            },
          },
        },
      },
    ]);
    const transport = new A2ATransport(
      TokenSource.literal({ serverUrl: 'wss://my-app.livekit.cloud', participantToken: 'tok' }),
      { baseUrl: 'http://mock/agent', threadId: 'AT_1' },
    );

    const { messages } = await collectTurn(await transport.requestMessageStream('hi'));

    expect(messages).toEqual([
      { id: 'artifact:AST_T:art_1', message: 'First' },
      { id: 'artifact:AST_T:art_2', message: 'Second' },
      { id: 'artifact:AST_T:art_1', message: 'First answer.' },
    ]);
  });

  test('an answer sent only as a status message (no artifact) is still emitted', async () => {
    mockSseStream([
      {
        statusUpdate: {
          taskId: 'AST_T',
          contextId: 'AT_1',
          status: {
            state: 'TASK_STATE_COMPLETED',
            message: {
              messageId: 'msg_X',
              role: 'ROLE_AGENT',
              parts: [{ text: 'Only via status.' }],
            },
          },
        },
      },
    ]);
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
      {
        baseUrl: 'http://mock/agent',
        threadId: 'AT_1',
      },
    );

    const { messages } = await collectTurn(await transport.requestMessageStream('hi'));

    expect(messages).toEqual([{ id: 'msg_X', message: 'Only via status.' }]);
  });

  test('surfaces the raw task states (SUBMITTED distinct from WORKING)', async () => {
    mockSseStream([
      { task: { contextId: 'AT_1', id: 'AST_T', status: { state: 'TASK_STATE_SUBMITTED' } } },
      {
        statusUpdate: {
          taskId: 'AST_T',
          contextId: 'AT_1',
          status: { state: 'TASK_STATE_WORKING' },
        },
      },
      {
        statusUpdate: {
          taskId: 'AST_T',
          contextId: 'AT_1',
          status: { state: 'TASK_STATE_COMPLETED' },
        },
      },
    ]);
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
      {
        baseUrl: 'http://mock/agent',
        threadId: 'AT_1',
      },
    );

    const { states } = await collectTurn(await transport.requestMessageStream('hi'));

    expect(states).toEqual(['submitted', 'working', 'completed']);
  });

  test("a working status update's text is the task status, not a message", async () => {
    const status = (state: string, messageId: string, text: string) => ({
      statusUpdate: {
        taskId: 'AST_T',
        contextId: 'AT_1',
        status: {
          state,
          message: {
            messageId,
            role: 'ROLE_AGENT',
            parts: [{ text }],
            metadata: { 'https://livekit.io/a2a/ext/agents/v1/progress': true },
          },
        },
      },
    });
    mockSseStream([
      status('TASK_STATE_WORKING', 'msg_1', 'Checking the calendar.'),
      { artifactUpdate: artifact('AST_T', 'Nothing tomorrow.', { lastChunk: true }) },
      status('TASK_STATE_INPUT_REQUIRED', 'msg_2', 'Would Friday work?'),
    ]);
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
      {
        baseUrl: 'http://mock/agent',
        threadId: 'AT_1',
      },
    );

    const { messages, states, taskStatuses } = await collectTurn(
      await transport.requestMessageStream('hi'),
    );

    expect(taskStatuses).toEqual(['Checking the calendar.']);
    // The answer and the agent's question are messages; the progress isn't.
    expect(messages).toEqual([
      { id: 'artifact:AST_T:art_1', message: 'Nothing tomorrow.' },
      { id: 'msg_2', message: 'Would Friday work?' },
    ]);
    expect(states).toEqual(['working', 'input-required']);
  });

  test('a failed turn carries the agent reason (status message text) as the failure', async () => {
    mockSseStream([
      { task: { contextId: 'AT_1', id: 'AST_T', status: { state: 'TASK_STATE_SUBMITTED' } } },
      {
        statusUpdate: {
          taskId: 'AST_T',
          contextId: 'AT_1',
          status: {
            state: 'TASK_STATE_FAILED',
            message: {
              messageId: 'msg_err',
              role: 'ROLE_AGENT',
              parts: [{ text: 'thread-not-found' }],
            },
          },
        },
      },
    ]);
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
      {
        baseUrl: 'http://mock/agent',
        threadId: 'AT_1',
      },
    );

    const items: Array<import('./A2ATransport').TextTurnStreamItem> = [];
    for await (const item of await transport.requestMessageStream('hi')) {
      items.push(item);
    }
    const failed = items.find((i) => i.kind === 'taskState' && i.state === 'failed');
    expect(failed).toEqual({
      kind: 'taskState',
      state: 'failed',
      failure: { message: 'thread-not-found' },
    });
  });

  test('a non-failed task state carries no failure field', async () => {
    mockSseStream([
      {
        statusUpdate: {
          taskId: 'AST_T',
          contextId: 'AT_1',
          status: { state: 'TASK_STATE_COMPLETED' },
        },
      },
    ]);
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
      {
        baseUrl: 'http://mock/agent',
        threadId: 'AT_1',
      },
    );

    const items: Array<import('./A2ATransport').TextTurnStreamItem> = [];
    for await (const item of await transport.requestMessageStream('hi')) {
      items.push(item);
    }
    expect(items).toEqual([{ kind: 'taskState', state: 'completed' }]);
  });
});

/** Build an artifactUpdate frame's `artifact` payload for the given task. */
function artifact(
  taskId: string,
  text: string,
  opts: { append?: boolean; lastChunk?: boolean; artifactId?: string } = {},
) {
  return {
    taskId,
    contextId: 'AT_1',
    artifact: { artifactId: opts.artifactId ?? 'art_1', name: 'answer', parts: [{ text }] },
    append: opts.append ?? false,
    lastChunk: opts.lastChunk ?? false,
  };
}

describe('A2ATransport.requestMessageStream cancellation', () => {
  test('aborting the signal cancels the A2A task via tasks/cancel, with the reason', async () => {
    const encoder = new TextEncoder();
    const bodies: Array<Record<string, any>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: URL | string, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(init.body as string) : {};
        bodies.push(body);
        if (body.method === 'message/stream') {
          // One SUBMITTED frame carrying a task id, then the stream stays open (turn in flight).
          const frame = {
            jsonrpc: '2.0',
            id: 1,
            result: {
              task: { id: 'TASK_1', contextId: 'AT_1', status: { state: 'TASK_STATE_SUBMITTED' } },
            },
          };
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
              // deliberately left open, so the turn is still streaming when we abort
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          });
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), { status: 200 });
      }),
    );

    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
      {
        baseUrl: 'http://mock/agent',
      },
    );
    const controller = new AbortController();
    const stream = await transport.requestMessageStream('hi', { signal: controller.signal });

    // Read the first frame so the transport captures the task id.
    const iterator = stream[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value).toEqual({ kind: 'taskState', state: 'submitted' });

    // Abort → a fire-and-forget tasks/cancel targeting the task, carrying the (string) reason.
    controller.abort('user stopped it');
    await vi.waitFor(() => expect(bodies.some((b) => b.method === 'tasks/cancel')).toBe(true));

    const cancel = bodies.find((b) => b.method === 'tasks/cancel')!;
    expect(cancel.params.id).toBe('TASK_1');
    // The automatic cancel is fire-and-forget, so it carries its own (bounded) signal, not the
    // already-aborted turn signal.
    const cancelInit = vi.mocked(fetch).mock.calls.at(-1)![1]!;
    expect(cancelInit.signal).toBeInstanceOf(AbortSignal);
    expect(cancelInit.signal!.aborted).toBe(false);
    // The task methods need the thread's contextId beside the id; it comes from the turn's frames.
    expect(cancel.params.contextId).toBe('AT_1');
    expect(cancel.params.metadata['https://livekit.io/a2a/ext/agents/v1/reason']).toBe(
      'user stopped it',
    );
  });

  test('cancelTask passes its signal to the request and rejects with Aborted', async () => {
    const signals: Array<AbortSignal | null | undefined> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_input: URL | string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            // An endpoint that never answers: only the signal can end the request.
            signals.push(init?.signal);
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      ),
    );
    const transport = new A2ATransport(
      TokenSource.literal({ serverUrl: 'wss://my-app.livekit.cloud', participantToken: 'tok' }),
      { baseUrl: 'http://mock/agent' },
    );
    const controller = new AbortController();

    const cancel = transport.cancelTask('TASK_1', { signal: controller.signal });
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]).toBe(controller.signal);
    controller.abort();

    await expect(cancel).rejects.toMatchObject({
      name: 'A2ATransportError',
      reason: A2ATransportErrorReason.Aborted,
    });
  });

  test('aborting before any task id is known does not send a cancel', async () => {
    const bodies: Array<Record<string, any>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: URL | string, init?: RequestInit) => {
        bodies.push(init?.body ? JSON.parse(init.body as string) : {});
        // A stream that never emits a frame, so no task id is ever captured.
        const stream = new ReadableStream<Uint8Array>({ start() {} });
        return new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }),
    );

    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
      {
        baseUrl: 'http://mock/agent',
      },
    );
    const controller = new AbortController();
    await transport.requestMessageStream('hi', { signal: controller.signal });

    controller.abort();
    // Give any (incorrect) cancel a chance to fire.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(bodies.some((b) => b.method === 'tasks/cancel')).toBe(false);
  });
});

describe('A2ATransport.requestMessageStream', () => {
  test('resolves the token again for every request, so a refreshed token is used', async () => {
    mockSseStream([]);
    let current = 'tok-1';
    const token = vi.fn(async () => current);
    const transport = new A2ATransport('wss://my-app.livekit.cloud', token, {
      baseUrl: 'http://mock/agent',
    });

    await collectTurn(await transport.requestMessageStream('one'));
    current = 'tok-2';
    await collectTurn(await transport.requestMessageStream('two'));
    await transport.cancelTask('TASK_1');

    const authorizations = vi
      .mocked(fetch)
      .mock.calls.map(([, init]) => (init?.headers as Record<string, string>).Authorization);
    expect(authorizations).toEqual(['Bearer tok-1', 'Bearer tok-2', 'Bearer tok-2']);
    expect(token).toHaveBeenCalledTimes(3);
  });

  test('stops waiting for credentials when its signal aborts', async () => {
    // The token never arrives, as for a thread the user switched away from mid-fetch.
    const transport = new A2ATransport(
      TokenSource.custom(() => new Promise(() => {})),
      {
        baseUrl: 'https://p.livekit.cloud/agents/a/dev/chat',
      },
    );
    const controller = new AbortController();
    const request = transport.requestMessageStream('hi', { signal: controller.signal });
    const rejection = expect(request).rejects.toMatchObject({
      name: 'A2ATransportError',
      reason: A2ATransportErrorReason.Aborted,
    });
    controller.abort('The thread was switched.');
    await rejection;
  });

  test('rejects with CredentialsFailed, caused by the token error, when the token source fails', async () => {
    // The token endpoint refuses to mint a token.
    const failure = new Error('token refused');
    const transport = new A2ATransport(
      TokenSource.custom(async () => {
        throw failure;
      }),
      {
        baseUrl: 'https://p.livekit.cloud/agents/a/dev/chat',
      },
    );

    await expect(transport.requestMessageStream('hi')).rejects.toMatchObject({
      name: 'A2ATransportError',
      reason: A2ATransportErrorReason.CredentialsFailed,
      cause: failure,
    });
  });

  test('rejects an aborted request with an A2ATransportError, not a DOMException', async () => {
    const transport = new A2ATransport(
      TokenSource.custom(() => new Promise(() => {})),
      {
        baseUrl: 'https://p.livekit.cloud/agents/a/dev/chat',
      },
    );
    const controller = new AbortController();
    const request = transport.requestMessageStream('hi', { signal: controller.signal });
    controller.abort();
    await expect(request).rejects.toBeInstanceOf(A2ATransportError);
  });
});

/** An unsigned JWT carrying `claims`; the transport only decodes it. */
function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'none' })}.${part(claims)}.sig`;
}

describe('agentEndpointUrl', () => {
  const server = 'wss://my-app.livekit.cloud';

  test("builds the URL from the token's agent dispatch", () => {
    const token = jwt({ roomConfig: { agents: [{ agentName: 'my-agent', deployment: 'dev' }] } });
    expect(agentEndpointUrl(server, token, 'chat')).toBe(
      'https://my-app.livekit.cloud/agents/my-agent/dev/chat',
    );
  });

  test('prefers the agentEndpoint grant to the dispatch', () => {
    const token = jwt({
      agentEndpoint: { call: true, agentName: 'dentist', deployment: 'default' },
      roomConfig: { agents: [{ agentName: 'my-agent', deployment: 'dev' }] },
    });
    expect(agentEndpointUrl(server, token, 'frontend')).toBe(
      'https://my-app.livekit.cloud/agents/dentist/default/frontend',
    );
  });

  test('a token with no deployment reaches the deployed agent, under `_`', () => {
    const token = jwt({ agentEndpoint: { call: true, agentName: 'my-agent' } });
    expect(agentEndpointUrl(server, token, 'chat')).toBe(
      'https://my-app.livekit.cloud/agents/my-agent/_/chat',
    );
  });

  test.each([
    ['wss://my-app.staging.livekit.cloud', 'https://my-app.staging.livekit.app'],
    ['wss://my-app.staging.livekit.cloud/', 'https://my-app.staging.livekit.app'],
    ['wss://my-staging.livekit.cloud', 'https://my-staging.livekit.cloud'],
    [
      'wss://my-app.staging.livekit.cloud.example.com',
      'https://my-app.staging.livekit.cloud.example.com',
    ],
    ['ws://localhost:7880', 'http://localhost:7880'],
  ])('%s serves its endpoints on %s', (serverUrl, origin) => {
    const token = jwt({ agentEndpoint: { call: true, agentName: 'my-agent' } });
    expect(agentEndpointUrl(serverUrl, token, 'chat')).toBe(`${origin}/agents/my-agent/_/chat`);
  });

  test('a token that names no agent is an error', () => {
    expect(() => agentEndpointUrl(server, jwt({ sub: 'u' }), 'chat')).toThrow(
      /no agent dispatch metadata/,
    );
  });
});

describe('A2ATransport endpoint', () => {
  test('sends to the endpoint under the agent and deployment its token names', async () => {
    const urls = mockFetch({});
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.staging.livekit.cloud',
        participantToken: jwt({
          roomConfig: { agents: [{ agentName: 'my-agent', deployment: 'dev' }] },
        }),
      }),
      {
        endpoint: 'chat',
      },
    );
    const stream = await transport.requestMessageStream('hi');
    await collectTurn(stream);
    expect(urls[0].toString()).toBe(
      'https://my-app.staging.livekit.app/agents/my-agent/dev/chat/v1',
    );
  });

  test('without an endpoint, sending is an error', async () => {
    const transport = new A2ATransport(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: 'tok',
      }),
    );
    await expect(transport.requestMessageStream('hi')).rejects.toThrow(/textEndpoint/);
  });
});

describe('A2ATransport.requestMessageStream teardown', () => {
  /** Stub fetch with a stream that sends one frame and then stays open; returns each request's signal. */
  function stubOpenStream() {
    const encoder = new TextEncoder();
    const signals: Array<AbortSignal> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: URL | string, init?: RequestInit) => {
        signals.push(init!.signal!);
        const frame = {
          jsonrpc: '2.0',
          id: 1,
          result: { task: { id: 'T', contextId: 'AT_1', status: { state: 'TASK_STATE_WORKING' } } },
        };
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
          },
        });
        return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
      }),
    );
    return signals;
  }

  function transport() {
    return new A2ATransport(
      TokenSource.literal({ serverUrl: 'wss://my-app.livekit.cloud', participantToken: 'tok' }),
      { baseUrl: 'http://mock/agent' },
    );
  }

  test('a consumer that stops iterating early aborts the rest of the request', async () => {
    const signals = stubOpenStream();
    const stream = await transport().requestMessageStream('hi');

    // eslint-disable-next-line no-unreachable-loop
    for await (const item of stream) {
      expect(item).toEqual({ kind: 'taskState', state: 'working' });
      break;
    }

    expect(signals[0].aborted).toBe(true);
  });

  test('aborting a stream that was never iterated tears the request down', async () => {
    const signals = stubOpenStream();
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, 'addEventListener');
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
    const a2a = transport();
    await a2a.requestMessageStream('hi', { signal: controller.signal });
    // The listener that stays on the caller's signal for the life of the turn (the last one added).
    const turnListener = addListener.mock.calls.at(-1)![1];

    controller.abort();

    expect(signals[0].aborted).toBe(true);
    expect(removeListener).toHaveBeenCalledWith('abort', turnListener);
    // Nothing is left for a later disconnect() to abort.
    expect(
      (a2a as unknown as { activeControllers: Set<AbortController> }).activeControllers.size,
    ).toBe(0);
  });
});

describe('A2ATransport connect/disconnect ordering', () => {
  /** A token that only arrives when `resolve` is called. */
  function deferredToken() {
    let resolve!: (token: string) => void;
    const promise = new Promise<string>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  /** Stub fetch with an SSE stream that stays open, and that fails like fetch does when aborted. */
  function stubAbortableFetch() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: URL | string, init?: RequestInit) => {
        const signal = init!.signal!;
        if (signal.aborted) {
          throw new DOMException('aborted', 'AbortError');
        }
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            signal.addEventListener('abort', () =>
              controller.error(new DOMException('aborted', 'AbortError')),
            );
          },
        });
        return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
      }),
    );
  }

  test('disconnect() while a request fetches its token aborts that request', async () => {
    stubAbortableFetch();
    const token = deferredToken();
    const transport = new A2ATransport('wss://my-app.livekit.cloud', () => token.promise, {
      baseUrl: 'http://mock/agent',
    });

    const request = transport.requestMessageStream('hi').then((stream) => collectTurn(stream));
    const disconnected = transport.disconnect();
    token.resolve('tok');

    await disconnected;
    await expect(request).rejects.toMatchObject({ reason: A2ATransportErrorReason.Aborted });
  });

  test('a request waits for a connect() in flight before it starts', async () => {
    stubSse();
    const tokens: Array<ReturnType<typeof deferredToken>> = [];
    const transport = new A2ATransport(
      'wss://my-app.livekit.cloud',
      () => {
        const token = deferredToken();
        tokens.push(token);
        return token.promise;
      },
      { baseUrl: 'http://mock/agent' },
    );

    const connected = transport.connect();
    const request = transport.requestMessageStream('hi');
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Only connect() has asked for a token: the request is waiting for it to finish.
    expect(tokens).toHaveLength(1);

    tokens[0].resolve('tok');
    await connected;
    await vi.waitFor(() => expect(tokens).toHaveLength(2));
    tokens[1].resolve('tok');
    await collectTurn(await request);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('requests set up in parallel', async () => {
    stubSse();
    const tokens: Array<ReturnType<typeof deferredToken>> = [];
    const transport = new A2ATransport(
      'wss://my-app.livekit.cloud',
      () => {
        const token = deferredToken();
        tokens.push(token);
        return token.promise;
      },
      { baseUrl: 'http://mock/agent' },
    );

    const first = transport.requestMessageStream('one');
    const second = transport.requestMessageStream('two');
    // Both are fetching their token at once; neither waits for the other.
    await vi.waitFor(() => expect(tokens).toHaveLength(2));
    tokens.forEach((token) => token.resolve('tok'));
    await collectTurn(await first);
    await collectTurn(await second);
  });

  /** Stub fetch with an SSE stream that ends straight away. */
  function stubSse() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { headers: { 'content-type': 'text/event-stream' } })),
    );
  }
});

describe('A2ATransport SSE parsing', () => {
  test('splits CRLF-separated events, even when a separator spans two reads', async () => {
    const encoder = new TextEncoder();
    const event = (text: string, id: string) =>
      `data: ${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { message: { messageId: id, role: 'ROLE_AGENT', parts: [{ text }] } },
      })}`;
    // The first separator is cut in half between two chunks.
    const chunks = [`${event('One.', 'm1')}\r\n`, `\r\n${event('Two.', 'm2')}\r\n\r\n`];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
            controller.close();
          },
        });
        return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
      }),
    );
    const transport = new A2ATransport(
      TokenSource.literal({ serverUrl: 'wss://my-app.livekit.cloud', participantToken: 'tok' }),
      { baseUrl: 'http://mock/agent' },
    );

    const { messages } = await collectTurn(await transport.requestMessageStream('hi'));

    expect(messages).toEqual([
      { id: 'm1', message: 'One.' },
      { id: 'm2', message: 'Two.' },
    ]);
  });
});

describe('A2ATransport JSON-RPC errors', () => {
  function transport() {
    return new A2ATransport(
      TokenSource.literal({ serverUrl: 'wss://my-app.livekit.cloud', participantToken: 'tok' }),
      { baseUrl: 'http://mock/agent' },
    );
  }

  function stubResponse(body: string, contentType: string) {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(body, { status: 200, headers: { 'content-type': contentType } }),
      ),
    );
  }

  const rpcError = { jsonrpc: '2.0', id: 1, error: { code: -32001, message: 'Task not found' } };

  test('an SSE error frame rejects the stream with MessageStreamRpcError', async () => {
    stubResponse(`data: ${JSON.stringify(rpcError)}\n\n`, 'text/event-stream');
    const stream = await transport().requestMessageStream('hi');
    await expect(collectTurn(stream)).rejects.toMatchObject({
      name: 'A2ATransportError',
      reason: A2ATransportErrorReason.MessageStreamRpcError,
      rpcCode: -32001,
      message: expect.stringContaining('Task not found'),
    });
  });

  test('a plain JSON error response rejects the stream with MessageStreamRpcError', async () => {
    stubResponse(JSON.stringify(rpcError), 'application/json');
    const stream = await transport().requestMessageStream('hi');
    await expect(collectTurn(stream)).rejects.toMatchObject({
      reason: A2ATransportErrorReason.MessageStreamRpcError,
      rpcCode: -32001,
    });
  });

  test('a plain JSON result response is handled like a single SSE frame', async () => {
    const result = {
      jsonrpc: '2.0',
      id: 1,
      result: {
        message: { messageId: 'm1', role: 'ROLE_AGENT', parts: [{ text: 'Hello.' }] },
      },
    };
    stubResponse(JSON.stringify(result), 'application/json; charset=utf-8');
    const { messages } = await collectTurn(await transport().requestMessageStream('hi'));
    expect(messages).toEqual([{ id: 'm1', message: 'Hello.' }]);
  });

  test('cancelTask rejects with CancelTaskRpcError on an HTTP 200 JSON-RPC error', async () => {
    stubResponse(JSON.stringify(rpcError), 'application/json');
    await expect(transport().cancelTask('TASK_1')).rejects.toMatchObject({
      name: 'A2ATransportError',
      reason: A2ATransportErrorReason.CancelTaskRpcError,
      rpcCode: -32001,
      status: 200,
    });
  });

  test('cancelTask resolves on a JSON-RPC result', async () => {
    stubResponse(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), 'application/json');
    await expect(transport().cancelTask('TASK_1')).resolves.toBeUndefined();
  });
});

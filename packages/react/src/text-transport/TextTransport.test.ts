import { describe, test, expect, vi, afterEach } from 'vitest';

import { TextTransport } from './TextTransport';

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

const credentials = async () => ({
  serverUrl: 'wss://my-app.livekit.cloud',
  participantToken: 'tok',
});

describe('TextTransport.loadThreadMessagesPage', () => {
  test('returns an empty page without a request when there is no thread yet', async () => {
    const urls = mockFetch({});
    const transport = new TextTransport({ getCredentials: credentials });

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
    const transport = new TextTransport({ getCredentials: credentials, threadId: 'AT_1' });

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
    const transport = new TextTransport({
      getCredentials: credentials,
      threadId: 'AT_1',
      publicApiUrl: 'http://localhost:8787',
    });

    const page = await transport.loadThreadMessagesPage({ pageSize: 5, cursor: 'older' });

    expect(page).toEqual({ messages: [], olderCursor: null });
    expect(urls[0].origin).toBe('http://localhost:8787');
    expect(urls[0].searchParams.get('page.cursor')).toBe('older');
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
async function collectTurn(stream: AsyncGenerator<import('./TextTransport').TextTurnStreamItem>) {
  const messages: Array<{ id: string; message: string }> = [];
  const states: Array<string> = [];
  for await (const item of stream) {
    if (item.kind === 'message') {
      messages.push({ id: item.message.id, message: item.message.message });
    } else {
      states.push(item.state);
    }
  }
  return { messages, states };
}

describe('TextTransport.requestMessageStream', () => {
  const streamCredentials = async () => ({
    serverUrl: 'wss://my-app.livekit.cloud',
    participantToken: 'tok',
  });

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
    const transport = new TextTransport({
      getCredentials: streamCredentials,
      baseUrl: 'http://mock/agent',
      threadId: 'AT_1',
    });

    const { messages, states } = await collectTurn(await transport.requestMessageStream('hi'));

    // Every message delta is the same, growing bubble — one id, no `msg_T3` echo.
    expect(new Set(messages.map((m) => m.id))).toEqual(new Set(['artifact:AST_T']));
    expect(messages.at(-1)).toEqual({ id: 'artifact:AST_T', message: "We're open." });
    expect(states).toContain('completed');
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
    const transport = new TextTransport({
      getCredentials: streamCredentials,
      baseUrl: 'http://mock/agent',
      threadId: 'AT_1',
    });

    const { messages } = await collectTurn(await transport.requestMessageStream('hi'));

    expect(messages).toEqual([{ id: 'msg_X', message: 'Only via status.' }]);
  });

  test('surfaces the raw task states (SUBMITTED distinct from WORKING)', async () => {
    mockSseStream([
      { task: { contextId: 'AT_1', id: 'AST_T', status: { state: 'TASK_STATE_SUBMITTED' } } },
      { statusUpdate: { taskId: 'AST_T', contextId: 'AT_1', status: { state: 'TASK_STATE_WORKING' } } },
      { statusUpdate: { taskId: 'AST_T', contextId: 'AT_1', status: { state: 'TASK_STATE_COMPLETED' } } },
    ]);
    const transport = new TextTransport({
      getCredentials: streamCredentials,
      baseUrl: 'http://mock/agent',
      threadId: 'AT_1',
    });

    const { states } = await collectTurn(await transport.requestMessageStream('hi'));

    expect(states).toEqual(['submitted', 'working', 'completed']);
  });
});

/** Build an artifactUpdate frame's `artifact` payload for the given task. */
function artifact(
  taskId: string,
  text: string,
  opts: { append?: boolean; lastChunk?: boolean } = {},
) {
  return {
    taskId,
    contextId: 'AT_1',
    artifact: { artifactId: 'art_1', name: 'answer', parts: [{ text }] },
    append: opts.append ?? false,
    lastChunk: opts.lastChunk ?? false,
  };
}

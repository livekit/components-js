import { describe, test, expect, vi, afterEach } from 'vitest';
import { TokenSource } from 'livekit-client';

import {
  ThreadClient,
  ThreadClientError,
  ThreadClientErrorReason,
  publicApiUrlFromServerUrl,
  threadItemToThreadMessage,
} from './ThreadClient';

type Call = { url: URL; init: RequestInit };

/** Stub global fetch with a queue of responses, recording each call. */
function mockFetch(...responses: Array<{ status?: number; body?: unknown }>) {
  const calls: Array<Call> = [];
  const fetchMock = vi.fn(async (input: URL | string, init: RequestInit = {}) => {
    calls.push({ url: new URL(input.toString()), init });
    const next = responses.shift() ?? {};
    const text = typeof next.body === 'string' ? next.body : JSON.stringify(next.body ?? {});
    return new Response(text, { status: next.status ?? 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('publicApiUrlFromServerUrl', () => {
  test('maps LiveKit Cloud project urls to the Cloud Public API', () => {
    expect(publicApiUrlFromServerUrl('wss://my-app-abc.staging.livekit.cloud')).toBe(
      'https://beta-api.staging.livekit.cloud',
    );
    expect(publicApiUrlFromServerUrl('https://my-app-abc.staging.livekit.cloud/')).toBe(
      'https://beta-api.staging.livekit.cloud',
    );
    expect(publicApiUrlFromServerUrl('wss://my-app-abc.livekit.cloud')).toBe(
      'https://beta-api.livekit.cloud',
    );
  });

  test('uses any other host as-is', () => {
    expect(publicApiUrlFromServerUrl('ws://localhost:7880')).toBe('http://localhost:7880');
    expect(publicApiUrlFromServerUrl('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080');
    expect(publicApiUrlFromServerUrl('https://livekit.example.com')).toBe(
      'https://livekit.example.com',
    );
  });
});

describe('ThreadClient', () => {
  const serverUrl = 'wss://my-app.livekit.cloud';

  test('create posts to the project threads and sends the bearer token', async () => {
    const calls = mockFetch({ body: { thread: { threadId: 'AT_1', scope: 'user-1' } } });
    const client = new ThreadClient(serverUrl, 'tok');

    const thread = await client.create({
      scope: 'user-1',
      attributes: { title: 'Hi' },
      idleTtlSeconds: 3600,
    });

    expect(thread.threadId).toBe('AT_1');
    expect(calls[0].url.toString()).toBe('https://beta-api.livekit.cloud/v0/projects/p_/threads');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      scope: 'user-1',
      attributes: { title: 'Hi' },
      idleTtl: '3600s',
    });
  });

  test('a token function is called for every request', async () => {
    mockFetch(
      { body: { thread: { threadId: 'AT_1' } } },
      { body: { thread: { threadId: 'AT_1' } } },
    );
    let n = 0;
    const client = new ThreadClient(serverUrl, async () => `tok-${++n}`);

    await client.get('AT_1');
    await client.get('AT_1');
    expect(n).toBe(2);
  });

  test('list sends scope + page params and returns the next cursor', async () => {
    const calls = mockFetch({
      body: { items: [{ threadId: 'AT_2' }], pageInfo: { nextCursor: 'c2', hasMore: true } },
    });
    const client = new ThreadClient(serverUrl, 'tok');

    const page = await client.list({ scope: 'user-1', pageToken: 'c1', limit: 5 });

    // The wire thread carries only threadId; the user-facing shape fills the rest with null.
    expect(page).toEqual({
      results: [
        {
          threadId: 'AT_2',
          scope: null,
          attributes: null,
          createdAt: null,
          lastActive: null,
          expiresAt: null,
          idleTtl: null,
          databaseId: null,
        },
      ],
      nextPageToken: 'c2',
    });
    expect(calls[0].url.pathname).toBe('/v0/projects/p_/threads');
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({
      scope: 'user-1',
      'page.cursor': 'c1',
      'page.pageSize': '5',
    });
  });

  test('listAll follows the cursor until the last page', async () => {
    const calls = mockFetch(
      { body: { items: [{ threadId: 'AT_1' }], pageInfo: { nextCursor: 'c2' } } },
      { body: { items: [{ threadId: 'AT_2' }], pageInfo: { nextCursor: '' } } },
    );
    const client = new ThreadClient(serverUrl, 'tok');

    const ids: Array<string> = [];
    for await (const thread of client.listAll({ scope: 'user-1' })) {
      ids.push(thread.threadId);
    }

    expect(ids).toEqual(['AT_1', 'AT_2']);
    expect(calls[0].url.searchParams.has('page.cursor')).toBe(false);
    expect(calls[1].url.searchParams.get('page.cursor')).toBe('c2');
  });

  test('items maps sortOrder and agent onto the query', async () => {
    const calls = mockFetch({ body: { items: [] } });
    const client = new ThreadClient(serverUrl, 'tok');

    const page = await client.items('AT_1', { agent: 'dentist', sortOrder: 'desc' });

    expect(page).toEqual({ results: [], nextPageToken: null });
    expect(calls[0].url.pathname).toBe('/v0/projects/p_/threads/AT_1/items');
    expect(calls[0].url.searchParams.get('agent')).toBe('dentist');
    expect(calls[0].url.searchParams.get('sortOrder')).toBe('SORT_ORDER_DESC');
  });

  test('update patches, delete deletes, tasks filters by status', async () => {
    const calls = mockFetch(
      { body: { thread: { threadId: 'AT_1' } } },
      { body: {} },
      { body: { items: [{ taskId: 'T_1', status: 'WORKING' }] } },
    );
    const client = new ThreadClient(serverUrl, 'tok');

    await client.update('AT_1', { attributes: { title: '' } });
    await client.delete('AT_1');
    const tasks = await client.tasks('AT_1', { status: 'WORKING' });

    expect(calls[0].init.method).toBe('PATCH');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ attributes: { title: '' } });
    expect(calls[1].init.method).toBe('DELETE');
    expect(calls[1].url.pathname).toBe('/v0/projects/p_/threads/AT_1');
    expect(calls[2].url.searchParams.get('status')).toBe('WORKING');
    expect(tasks.results[0].taskId).toBe('T_1');
  });

  test('maps numeric gRPC error codes and falls back on the HTTP status', async () => {
    mockFetch(
      { status: 403, body: { code: 7, message: 'grant does not allow this', details: [] } },
      { status: 404, body: 'not here' },
    );
    const client = new ThreadClient(serverUrl, 'tok');

    const denied = await client.get('AT_1').catch((e) => e);
    expect(denied).toBeInstanceOf(ThreadClientError);
    expect(denied).toMatchObject({
      status: 403,
      reason: ThreadClientErrorReason.PermissionDenied,
      reasonName: 'PermissionDenied',
      message: 'grant does not allow this',
    });

    const missing = await client.get('AT_2').catch((e) => e);
    expect(missing).toMatchObject({
      status: 404,
      reason: ThreadClientErrorReason.NotFound,
      reasonName: 'NotFound',
      message: 'not here',
    });
  });

  test("a server's gRPC `aborted` or `ok` code falls back on the HTTP status", async () => {
    mockFetch(
      { status: 409, body: { code: 'aborted', message: 'conflict' } },
      { status: 500, body: { code: 0, message: 'odd' } },
    );
    const client = new ThreadClient(serverUrl, 'tok');

    await expect(client.get('AT_1')).rejects.toMatchObject({
      reason: ThreadClientErrorReason.AlreadyExists,
    });
    await expect(client.get('AT_1')).rejects.toMatchObject({
      reason: ThreadClientErrorReason.Internal,
    });
  });

  test('an already-aborted signal rejects with Aborted without sending a request', async () => {
    const calls = mockFetch({ body: { thread: { threadId: 'AT_1' } } });
    const client = new ThreadClient(serverUrl, 'tok');
    const controller = new AbortController();
    controller.abort();

    await expect(client.get('AT_1', { signal: controller.signal })).rejects.toMatchObject({
      name: 'ThreadClientError',
      reason: ThreadClientErrorReason.Aborted,
    });
    expect(calls).toHaveLength(0);
  });

  test('a failed token fetch rejects with CredentialsFailed, caused by the token error', async () => {
    // The token endpoint refuses to mint a token.
    const calls = mockFetch({ body: { thread: { threadId: 'AT_1' } } });
    const failure = new Error('token refused');
    const client = new ThreadClient(serverUrl, async () => {
      throw failure;
    });

    await expect(client.delete('AT_1')).rejects.toMatchObject({
      name: 'ThreadClientError',
      reason: ThreadClientErrorReason.CredentialsFailed,
      cause: failure,
    });
    expect(calls).toHaveLength(0);
  });

  test('aborting while the token is being fetched rejects with Aborted without a request', async () => {
    const calls = mockFetch({ body: { thread: { threadId: 'AT_1' } } });
    const client = new ThreadClient(serverUrl, () => new Promise<string>(() => {}));
    const controller = new AbortController();

    const request = client.delete('AT_1', { signal: controller.signal });
    controller.abort();

    await expect(request).rejects.toMatchObject({ reason: ThreadClientErrorReason.Aborted });
    expect(calls).toHaveLength(0);
  });

  test('aborting an in-flight request rejects with Aborted', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_input: URL | string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      ),
    );
    const client = new ThreadClient(serverUrl, 'tok');
    const controller = new AbortController();

    const request = client.get('AT_1', { signal: controller.signal });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    controller.abort();

    await expect(request).rejects.toMatchObject({ reason: ThreadClientErrorReason.Aborted });
  });

  /** Stub fetch with a response whose headers arrive but whose body never finishes (until aborted). */
  function stubStalledBody() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: URL | string, init?: RequestInit) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"thread":'));
            init?.signal?.addEventListener('abort', () =>
              controller.error(new DOMException('aborted', 'AbortError')),
            );
          },
        });
        return new Response(body, { status: 200 });
      }),
    );
  }

  test('a body that stalls after the headers still times out', async () => {
    stubStalledBody();
    const client = new ThreadClient(serverUrl, 'tok', { requestTimeoutMilliseconds: 20 });

    await expect(client.get('AT_1')).rejects.toMatchObject({
      name: 'ThreadClientError',
      reason: ThreadClientErrorReason.DeadlineExceeded,
      status: 200,
    });
  });

  test('aborting while the body is being read rejects with Aborted', async () => {
    stubStalledBody();
    const client = new ThreadClient(serverUrl, 'tok');
    const controller = new AbortController();

    const request = client.get('AT_1', { signal: controller.signal });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();

    await expect(request).rejects.toMatchObject({ reason: ThreadClientErrorReason.Aborted });
  });

  test('a response that is not valid JSON rejects with BodyParseFailed', async () => {
    mockFetch({ status: 200, body: 'not json' });
    const client = new ThreadClient(serverUrl, 'tok');

    const error = await client.get('AT_1').catch((e) => e);
    expect(error).toMatchObject({
      name: 'ThreadClientError',
      reason: ThreadClientErrorReason.BodyParseFailed,
      status: 200,
    });
    expect(error.cause).toBeInstanceOf(SyntaxError);
  });

  test('a network failure rejects with FetchFailed, keeping the fetch error as its cause', async () => {
    const networkError = new TypeError('Failed to fetch');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw networkError;
      }),
    );
    const client = new ThreadClient(serverUrl, 'tok');

    const error = await client.get('AT_1').catch((e) => e);
    expect(error).toMatchObject({
      name: 'ThreadClientError',
      reason: ThreadClientErrorReason.FetchFailed,
      status: 0,
    });
    expect(error.cause).toBe(networkError);
  });

  test('baseUrl overrides the derived Public API url', async () => {
    const calls = mockFetch({ body: { items: [] } });
    const client = new ThreadClient(serverUrl, 'tok', { baseUrl: 'http://localhost:8787/' });

    await client.list({ scope: 's' });
    expect(calls[0].url.origin).toBe('http://localhost:8787');
  });
});

describe('threadItemToThreadMessage', () => {
  const createdAt = '2026-11-19T10:00:00Z';

  test('maps user / assistant text messages onto a text message with a role', () => {
    expect(
      threadItemToThreadMessage({
        messageId: 'm1',
        seq: '3',
        item: {
          message: {
            id: 'item-1',
            role: 'ASSISTANT',
            content: [{ text: 'Hello ' }, { text: 'there' }],
            createdAt,
          },
        },
      }),
    ).toEqual({
      type: 'text',
      id: 'item-1',
      seq: '3',
      text: 'Hello there',
      timestamp: Date.parse(createdAt),
      role: 'assistant',
      modality: 'text',
      status: 'complete',
    });

    // Without an inner id, the item falls back to messageId-seq.
    expect(
      threadItemToThreadMessage({
        messageId: 'm2',
        seq: 4,
        item: { message: { role: 'USER', content: [{ text: 'hi' }] } },
      }),
    ).toMatchObject({
      type: 'text',
      id: 'm2-4',
      seq: 4,
      text: 'hi',
      role: 'user',
    });
  });

  test('exposes system and developer messages under the system role', () => {
    expect(
      threadItemToThreadMessage({
        item: { message: { id: 's', role: 'SYSTEM', content: [{ text: 'be nice' }] } },
      }),
    ).toMatchObject({
      type: 'text',
      id: 's',
      text: 'be nice',
      role: 'system',
    });
    expect(
      threadItemToThreadMessage({
        item: { message: { id: 'd', role: 'DEVELOPER', content: [{ text: 'tools...' }] } },
      }),
    ).toMatchObject({ role: 'developer' });
  });

  test('carries the thread partition and message metadata when present', () => {
    expect(
      threadItemToThreadMessage({
        agent: 'frontend',
        item: {
          message: {
            id: 'x',
            role: 'ASSISTANT',
            content: [{ text: 'hi' }],
            extra: { tone: 'warm' },
          },
        },
      }),
    ).toMatchObject({ partition: 'frontend', metadata: { tone: 'warm' } });
  });

  test('maps tool calls, their output, handoffs and config updates to their own variants', () => {
    expect(
      threadItemToThreadMessage({
        item: {
          functionCall: { id: 'fc', callId: 'c1', name: 'lookup', arguments: '{"q":1}', createdAt },
        },
      }),
    ).toEqual({
      type: 'toolCall',
      id: 'fc',
      timestamp: Date.parse(createdAt),
      callId: 'c1',
      name: 'lookup',
      arguments: '{"q":1}',
      role: 'assistant',
    });

    expect(
      threadItemToThreadMessage({
        item: { functionCallOutput: { id: 'fo', callId: 'c1', name: 'lookup', output: 'ok' } },
      }),
    ).toMatchObject({ type: 'toolOutput', callId: 'c1', output: 'ok', isError: false });

    expect(
      threadItemToThreadMessage({ item: { agentHandoff: { id: 'h', newAgentId: 'billing' } } }),
    ).toMatchObject({ type: 'handoff', fromAgentId: null, toAgentId: 'billing' });

    expect(
      threadItemToThreadMessage({
        item: { agentConfigUpdate: { id: 'u', toolsAdded: ['refund'] } },
      }),
    ).toMatchObject({
      type: 'configUpdate',
      instructions: null,
      toolsAdded: ['refund'],
      toolsRemoved: [],
    });
  });

  test('returns null only for an item with no known kind', () => {
    expect(threadItemToThreadMessage({ messageId: 'm', seq: 1 })).toBeNull();
    expect(threadItemToThreadMessage({ item: {} })).toBeNull();
  });
});

/** An unsigned JWT carrying `claims`; the client only decodes it. */
function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'none' })}.${part(claims)}.sig`;
}

describe('ThreadClient from a token source', () => {
  test('a configurable source is fetched with the token options, not the client options', async () => {
    const calls = mockFetch({ body: { thread: { threadId: 'AT_1' } } });
    const token = jwt({ sub: 'browser:1' });
    const fetchSpy = vi.fn(async () => ({
      serverUrl: 'wss://my-app.staging.livekit.cloud',
      participantToken: token,
    }));
    const client = new ThreadClient(TokenSource.custom(fetchSpy), {
      participantIdentity: 'browser:1',
      requestTimeoutMilliseconds: 5000,
    });

    await client.get('AT_1');

    expect(fetchSpy).toHaveBeenCalledWith({ participantIdentity: 'browser:1' });
    // A staging project's server url picks the staging Public API.
    expect(calls[0].url.href).toBe(
      'https://beta-api.staging.livekit.cloud/v0/projects/p_/threads/AT_1',
    );
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
  });

  test('a fixed source works too, and baseUrl still overrides the Public API', async () => {
    const calls = mockFetch({ body: { thread: { threadId: 'AT_1' } } });
    const client = new ThreadClient(
      TokenSource.literal({ serverUrl: 'wss://my-app.livekit.cloud', participantToken: 'tok' }),
      { baseUrl: 'http://localhost:9999/' },
    );

    await client.get('AT_1');

    expect(calls[0].url.href).toBe('http://localhost:9999/v0/projects/p_/threads/AT_1');
  });

  test("list and create default to the token's thread scope, or else its identity", async () => {
    const calls = mockFetch(
      { body: { items: [] } },
      { body: { thread: { threadId: 'AT_1' } } },
      { body: { items: [] } },
    );
    const scoped = new ThreadClient(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: jwt({
          sub: 'browser:1',
          agentThread: { scope: 'account:7', list: true },
        }),
      }),
    );
    await scoped.list();
    await scoped.create();
    expect(calls[0].url.searchParams.get('scope')).toBe('account:7');
    expect(JSON.parse(calls[1].init.body as string)).toEqual({ scope: 'account:7' });

    const identityOnly = new ThreadClient(
      TokenSource.literal({
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: jwt({ sub: 'browser:1' }),
      }),
    );
    await identityOnly.list({ limit: 5 });
    expect(calls[2].url.searchParams.get('scope')).toBe('browser:1');
  });
});

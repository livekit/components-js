import { describe, test, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

import { useThread } from './useThread';
import { useThreadMessages } from './useThreadMessages';
import { threadOperationLock } from './useThreadList';
import { TokenSource } from 'livekit-client';
import { configurableSource, echoThreadSource, fakeToken, fixedSource } from './test-utils';

/**
 * Stand in for the Public API's GetThreadItems over `count` text items (`m1` oldest … `mN` newest),
 * honouring sortOrder=desc paging. `gate`, when set, holds every response until it resolves. Each item is
 * in the `default` partition unless `partitionOf` says otherwise, and the `agent` query filters by it.
 * The token sources are literal/custom (no network), so the only global fetches recorded here are items
 * requests.
 */
function mockItemsApi(
  count: number,
  options: {
    fail?: () => boolean;
    gate?: Promise<void>;
    partitionOf?: (index: number) => string;
  } = {},
) {
  const requests: Array<URL> = [];
  const allItems = Array.from({ length: count }, (_, i) => ({
    agent: options.partitionOf?.(i) ?? 'default',
    seq: i + 1,
    item: {
      message: {
        id: `m${i + 1}`,
        role: i % 2 === 0 ? 'USER' : 'ASSISTANT',
        content: [{ text: `text ${i + 1}` }],
      },
    },
  }));

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL | string) => {
      const url = new URL(input.toString());
      requests.push(url);
      await options.gate;
      if (options.fail?.()) {
        return new Response(JSON.stringify({ code: 14, message: 'unavailable' }), { status: 503 });
      }
      const partition = url.searchParams.get('agent');
      const items = partition ? allItems.filter((item) => item.agent === partition) : allItems;
      const pageSize = Number(url.searchParams.get('page.pageSize'));
      const cursor = url.searchParams.get('page.cursor');
      const end = cursor ? Number(cursor) : items.length;
      const start = Math.max(0, end - pageSize);
      return new Response(
        JSON.stringify({
          items: items.slice(start, end).reverse(),
          pageInfo: { nextCursor: start > 0 ? String(start) : '', hasMore: start > 0 },
        }),
        { status: 200 },
      );
    }),
  );
  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useThreadMessages history', () => {
  test('useThread alone never fetches history', async () => {
    const requests = mockItemsApi(4);
    // The thread id is resolved by decoding the issued token (AT_1 is baked into it).
    const source = fixedSource('AT_1');
    const { result } = renderHook(() => useThread(source, { history: { pageSize: 2 } }));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.threadId).toBe('AT_1');
    expect(result.current.internal.history.status).toBe('idle');
    expect(requests).toHaveLength(0);
  });

  test('the first consumer loads the latest page; concurrent consumers share the one request', async () => {
    const requests = mockItemsApi(4);
    const source = fixedSource('AT_1');
    const { result } = renderHook(() => {
      const thread = useThread(source, { history: { pageSize: 2 } });
      return { a: useThreadMessages(thread), b: useThreadMessages(thread) };
    });

    await waitFor(() => expect(result.current.a.status).toBe('ready'));

    expect(requests).toHaveLength(1);
    expect(requests[0].pathname).toBe('/v0/projects/p_/threads/AT_1/items');
    expect(requests[0].searchParams.get('sortOrder')).toBe('SORT_ORDER_DESC');
    // The latest page, oldest first.
    expect(result.current.a.messages.map((m) => m.id)).toEqual(['m3', 'm4']);
    expect(result.current.b.messages).toBe(result.current.a.messages);
    expect(result.current.a.hasOlder).toBe(true);
    expect(result.current.a.error).toBeNull();
  });

  test('history loads wait for the thread operation lock', async () => {
    const requests = mockItemsApi(4);
    const source = fixedSource('AT_1');
    // Stand in for a send that holds the lock.
    const unlock = await threadOperationLock.lockWrite();
    const { result } = renderHook(() => {
      const thread = useThread(source, { history: { pageSize: 2 } });
      return useThreadMessages(thread);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requests).toHaveLength(0);
    expect(result.current.status).not.toBe('ready');

    unlock();
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests).toHaveLength(1);
    expect(result.current.messages.map((m) => m.id)).toEqual(['m3', 'm4']);
  });

  test('loadOlder pages back, prepending, until there is nothing older', async () => {
    mockItemsApi(5);
    const source = fixedSource('AT_1');
    const { result } = renderHook(() => {
      const thread = useThread(source, { history: { pageSize: 2 } });
      return useThreadMessages(thread);
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));

    let loadOlder: Promise<void>;
    act(() => {
      loadOlder = result.current.loadOlder();
    });
    expect(result.current.status).toBe('loading-older');
    await act(() => loadOlder);
    expect(result.current.messages.map((m) => m.id)).toEqual(['m2', 'm3', 'm4', 'm5']);
    expect(result.current.hasOlder).toBe(true);

    await act(() => result.current.loadOlder());
    expect(result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    expect(result.current).toMatchObject({ status: 'ready', hasOlder: false });

    // Nothing older: a no-op.
    await act(() => result.current.loadOlder());
    expect(result.current.messages).toHaveLength(5);
  });

  test('history loads ahead of messages that arrived live while it was in flight', async () => {
    let release!: () => void;
    mockItemsApi(2, { gate: new Promise<void>((resolve) => (release = resolve)) });
    const source = fixedSource('AT_1');
    const { result } = renderHook(() => {
      const thread = useThread(source, { history: { pageSize: 2 } });
      return { thread, messages: useThreadMessages(thread) };
    });

    // Let the token decode + history request get in flight (it is held by the gate).
    await waitFor(() => expect(result.current.messages.status).toBe('loading'));

    act(() =>
      result.current.thread.internal.messageStore.upsertMessage({
        id: 'live',
        timestamp: Date.now(),
        message: 'arrived first',
        origin: 'user',
        role: 'user',
      }),
    );
    await act(async () => release());
    await waitFor(() => expect(result.current.messages.status).toBe('ready'));

    expect(result.current.messages.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'live']);
  });

  test("refresh re-fetches the loaded pages ('loaded') or resets to the latest page ('latest')", async () => {
    const requests = mockItemsApi(6);
    const source = fixedSource('AT_1');
    const { result } = renderHook(() => {
      const thread = useThread(source, { history: { pageSize: 2 } });
      return useThreadMessages(thread);
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await act(() => result.current.loadOlder());
    expect(result.current.messages.map((m) => m.id)).toEqual(['m3', 'm4', 'm5', 'm6']);
    requests.length = 0;

    let refresh: Promise<void>;
    act(() => {
      refresh = result.current.refresh();
    });
    // The transcript stays on screen while refreshing.
    expect(result.current.status).toBe('refreshing');
    expect(result.current.messages).toHaveLength(4);
    await act(() => refresh);
    expect(requests).toHaveLength(2);
    expect(result.current.messages.map((m) => m.id)).toEqual(['m3', 'm4', 'm5', 'm6']);
    expect(result.current).toMatchObject({ status: 'ready', hasOlder: true });

    requests.length = 0;
    await act(() => result.current.refresh({ mode: 'latest' }));
    expect(requests).toHaveLength(1);
    expect(result.current.messages.map((m) => m.id)).toEqual(['m5', 'm6']);
    expect(result.current.hasOlder).toBe(true);
  });

  test('a failed request reports error, keeps the transcript, and refresh retries', async () => {
    let failing = true;
    mockItemsApi(2, { fail: () => failing });
    const source = fixedSource('AT_1');
    const { result } = renderHook(() => {
      const thread = useThread(source, { history: { pageSize: 2 } });
      return useThreadMessages(thread);
    });

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe('unavailable');
    expect(result.current.hasOlder).toBe(false);

    failing = false;
    await act(() => result.current.refresh());
    expect(result.current).toMatchObject({ status: 'ready', error: null });
    expect(result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  test('pageSize 0 disables history fetching', async () => {
    const requests = mockItemsApi(2);
    const source = fixedSource('AT_1');
    const { result } = renderHook(() => {
      const thread = useThread(source, { history: { pageSize: 0 } });
      return useThreadMessages(thread);
    });

    await act(async () => {});
    expect(result.current).toMatchObject({ status: 'disabled', hasOlder: false, error: null });
    await act(() => result.current.refresh());
    expect(requests).toHaveLength(0);
  });

  test('a thread created by the first send is marked loaded without fetching', async () => {
    const requests = mockItemsApi(2);
    // A configurable source whose token names no thread: the agent creates one on the first message.
    const source = configurableSource();
    const { result } = renderHook(() => {
      const thread = useThread(source, { history: { pageSize: 2 } });
      return { thread, messages: useThreadMessages(thread) };
    });

    // No thread id yet (the token decoded to none): nothing to fetch.
    await waitFor(() => expect(result.current.thread.status).toBe('ready'));
    expect(result.current.thread.threadId).toBeNull();
    expect(result.current.messages.status).toBe('idle');

    // The transport reports the thread it created on the first send.
    act(() => {
      result.current.thread.a2aTransport.emit('threadStarted', 'AT_new');
    });
    await waitFor(() => expect(result.current.thread.threadId).toBe('AT_new'));
    expect(result.current.messages).toMatchObject({ status: 'ready', hasOlder: false });
    expect(requests).toHaveLength(0);
  });

  test('changing the requested threadId (same source) re-decodes and loads the new thread', async () => {
    // A real configurable endpoint bakes the requested threadId into the token; `echoThreadSource`
    // mimics that. Changing the `threadId` option must switch threads even from a non-null one (the
    // state injection must not override the caller's explicit request).
    const requests = mockItemsApi(2);
    const source = echoThreadSource();
    const { result, rerender } = renderHook(
      ({ threadId }: { threadId: string | undefined }) => {
        const thread = useThread(source, { threadId, history: { pageSize: 2 } });
        return useThreadMessages(thread);
      },
      { initialProps: { threadId: 'AT_1' as string | undefined } },
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests[0].pathname).toBe('/v0/projects/p_/threads/AT_1/items');

    rerender({ threadId: 'AT_2' });
    await waitFor(() => expect(requests).toHaveLength(2));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests[1].pathname).toBe('/v0/projects/p_/threads/AT_2/items');
    expect(result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  test('clearing the requested threadId (AT_x -> undefined) starts a fresh conversation', async () => {
    // "New thread" in an app: the caller stops requesting a thread. The established thread must be
    // forgotten too, or the token would be re-minted for it and the decode would resume it.
    const requests = mockItemsApi(2);
    const requestedThreadIds: Array<string | undefined> = [];
    const source = TokenSource.custom(async (options) => {
      requestedThreadIds.push(options.threadId);
      return {
        serverUrl: 'wss://my-app.livekit.cloud',
        participantToken: fakeToken({ threadId: options.threadId }),
      };
    });
    const { result, rerender } = renderHook(
      ({ threadId }: { threadId: string | undefined }) => {
        const thread = useThread(source, { threadId, history: { pageSize: 2 } });
        return { thread, messages: useThreadMessages(thread) };
      },
      { initialProps: { threadId: 'AT_1' as string | undefined } },
    );
    await waitFor(() => expect(result.current.messages.status).toBe('ready'));
    expect(result.current.thread.threadId).toBe('AT_1');
    expect(result.current.messages.messages).toHaveLength(2);

    rerender({ threadId: undefined });
    await waitFor(() => expect(result.current.thread.status).toBe('ready'));
    expect(result.current.thread.threadId).toBeNull();
    // The token for the fresh conversation names no thread.
    expect(requestedThreadIds.at(-1)).toBeUndefined();
    // The old thread's transcript is dropped, and nothing is fetched for a thread that doesn't exist yet.
    expect(result.current.messages.messages).toEqual([]);
    expect(result.current.messages.status).toBe('idle');
    expect(requests).toHaveLength(1);
  });

  test('a thread started by the first send is kept when no threadId was ever requested', async () => {
    // The reset above only fires on a defined -> undefined transition of the requested id; a thread
    // the transport created on its own must survive re-renders with `threadId` still undefined.
    mockItemsApi(0);
    const source = echoThreadSource();
    const { result, rerender } = renderHook(() =>
      useThread(source, { threadId: undefined, history: { pageSize: 2 } }),
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    act(() => {
      result.current.a2aTransport.emit('threadStarted', 'AT_new');
    });
    expect(result.current.threadId).toBe('AT_new');
    rerender();
    expect(result.current.threadId).toBe('AT_new');
  });

  test('switching to another thread drops the transcript and loads the new thread', async () => {
    const requests = mockItemsApi(2);
    const { result, rerender } = renderHook(
      ({ source }) => {
        const thread = useThread(source, { history: { pageSize: 2 } });
        return useThreadMessages(thread);
      },
      { initialProps: { source: fixedSource('AT_1') } },
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));

    // A different token source decodes to a different thread id.
    rerender({ source: fixedSource('AT_2') });
    await waitFor(() => expect(requests).toHaveLength(2));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests[1].pathname).toBe('/v0/projects/p_/threads/AT_2/items');
    expect(result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
  });
});

describe('useThread history partition', () => {
  // m1–m4 are the front desk's conversation; m5 and m6 are a delegate's, in its own partition, where
  // the front desk's request (m5) is a user message.
  const frontDeskAndDelegate = (partition: string) => (index: number) =>
    index < 4 ? partition : 'backend';

  test("history reads the 'default' partition by default", async () => {
    const requests = mockItemsApi(6, { partitionOf: frontDeskAndDelegate('default') });
    const source = fixedSource('AT_1');
    const { result } = renderHook(() => useThreadMessages(useThread(source)));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(requests[0].searchParams.get('agent')).toBe('default');
    expect(result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
  });

  test('history reads the partition it is given', async () => {
    const requests = mockItemsApi(6, { partitionOf: frontDeskAndDelegate('frontend') });
    const source = fixedSource('AT_1');
    const { result } = renderHook(() =>
      useThreadMessages(useThread(source, { history: { partition: 'frontend' } })),
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(requests[0].searchParams.get('agent')).toBe('frontend');
    expect(result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
  });

  test('partition null reads every partition', async () => {
    const requests = mockItemsApi(6, { partitionOf: frontDeskAndDelegate('default') });
    const source = fixedSource('AT_1');
    const { result } = renderHook(() =>
      useThreadMessages(useThread(source, { history: { partition: null } })),
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(requests[0].searchParams.has('agent')).toBe(false);
    expect(result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6']);
  });

  test("each history message carries the partition it's in", async () => {
    mockItemsApi(6, { partitionOf: frontDeskAndDelegate('frontend') });
    const source = fixedSource('AT_1');
    const { result } = renderHook(() =>
      useThreadMessages(useThread(source, { history: { partition: null } })),
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(result.current.messages.map((m) => m.partition)).toEqual([
      'frontend',
      'frontend',
      'frontend',
      'frontend',
      'backend',
      'backend',
    ]);
  });

  test('changing the partition replaces the history with the new partition', async () => {
    const requests = mockItemsApi(6, { partitionOf: frontDeskAndDelegate('default') });
    const source = fixedSource('AT_1');
    const { result, rerender } = renderHook(
      ({ partition }: { partition: string }) =>
        useThreadMessages(useThread(source, { history: { partition } })),
      { initialProps: { partition: 'default' } },
    );
    await waitFor(() => expect(result.current.messages).toHaveLength(4));

    rerender({ partition: 'backend' });
    await waitFor(() => expect(result.current.messages.map((m) => m.id)).toEqual(['m5', 'm6']));
    expect(requests.map((r) => r.searchParams.get('agent'))).toEqual(['default', 'backend']);
    expect(result.current.status).toBe('ready');
  });
});

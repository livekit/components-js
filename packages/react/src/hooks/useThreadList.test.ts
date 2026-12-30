import { describe, test, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

import { threadOperationLock, ThreadListErrorReason, useThreadList } from './useThreadList';
import { TokenSource } from 'livekit-client';
import { ThreadClientError, ThreadClientErrorReason } from '../thread-client/ThreadClient';
import { TokenFetchTimeoutError } from './useThreadTokenSourceFetch';
import { fakeToken, identitySource, SERVER_URL } from './test-utils';

/**
 * Stand in for the Public API's ListThreads over `count` threads (`t1` newest … `tN` oldest), honouring
 * the forward cursor (an offset). The token sources are literal/custom (no network), so the only global
 * fetches recorded here are list requests. Its `threads` are the scope's threads, newest first: add
 * one to the front to start a thread.
 */
function mockThreadsApi(count: number, options: { fail?: () => boolean } = {}) {
  const requests: Array<URL> = [];
  const threads: Array<{ threadId: string; scope: string; lastActive?: string }> = Array.from(
    { length: count },
    (_, i) => ({ threadId: `t${i + 1}`, scope: 'user-1' }),
  );

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL | string) => {
      const url = new URL(input.toString());
      requests.push(url);
      if (options.fail?.()) {
        return new Response(JSON.stringify({ code: 14, message: 'unavailable' }), { status: 503 });
      }
      // GET a single thread by id (…/threads/<id>): like the Public API, a list token (one that
      // names no thread ids) isn't allowed to.
      if (url.pathname.split('/').pop() !== 'threads') {
        return new Response(
          JSON.stringify({
            code: 7,
            message: "the access token's agentThread grant doesn't allow this",
          }),
          { status: 403 },
        );
      }
      const pageSize = Number(url.searchParams.get('page.pageSize')) || count;
      const cursor = url.searchParams.get('page.cursor');
      const start = cursor ? Number(cursor) : 0;
      const end = Math.min(count, start + pageSize);
      return new Response(
        JSON.stringify({
          items: threads.slice(start, end),
          pageInfo: { nextCursor: end < count ? String(end) : '', hasMore: end < count },
        }),
        { status: 200 },
      );
    }),
  );
  return Object.assign(requests, { threads });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useThreadList', () => {
  test('loads the first page on mount, defaulting scope to the token identity', async () => {
    // Mount over 5 threads, 2 per page, with no explicit scope.
    const requests = mockThreadsApi(5);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));

    // It starts loading, then shows the first page.
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));

    // The first two threads are listed, with more to load.
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2']);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.error).toBeNull();
    // It listed the token identity's threads, one page's worth.
    expect(requests[0].pathname).toBe('/v0/projects/p_/threads');
    expect(requests[0].searchParams.get('scope')).toBe('user-1');
    expect(requests[0].searchParams.get('page.pageSize')).toBe('2');
  });

  test('loadMore appends the next page until there is nothing more', async () => {
    // Load the first page of 5 threads, 2 per page.
    mockThreadsApi(5);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    // Load the second page: `loading-more` while it runs, then appended.
    let loadMore: Promise<void>;
    act(() => {
      loadMore = result.current.loadMore();
    });
    expect(result.current.status).toBe('loading-more');
    await act(() => loadMore);
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2', 't3', 't4']);
    expect(result.current.hasMore).toBe(true);

    // Load the last page: nothing more after it.
    await act(() => result.current.loadMore());
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual([
      't1',
      't2',
      't3',
      't4',
      't5',
    ]);
    expect(result.current).toMatchObject({ status: 'ready', hasMore: false });

    // Nothing more: a no-op.
    await act(() => result.current.loadMore());
    expect(result.current.threads).toHaveLength(5);
  });

  test('refresh re-fetches from the first page and replaces the list', async () => {
    const requests = mockThreadsApi(4);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await act(() => result.current.loadMore());
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2', 't3', 't4']);
    requests.length = 0;

    let refresh: Promise<void>;
    act(() => {
      refresh = result.current.refresh();
    });
    // The current list stays on screen while refreshing.
    expect(result.current.status).toBe('refreshing');
    expect(result.current.threads).toHaveLength(4);
    await act(() => refresh);
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2']);
    expect(result.current).toMatchObject({ status: 'ready', hasMore: true });
    expect(requests).toHaveLength(1);
  });

  test('a failed request reports error, keeps the list, and refresh retries', async () => {
    let failing = true;
    mockThreadsApi(2, { fail: () => failing });
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));

    // The error is RequestFailed, caused by the API's error.
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error?.reason).toBe(ThreadListErrorReason.RequestFailed);
    expect(result.current.error?.cause).toBeInstanceOf(ThreadClientError);
    expect(result.current.error?.cause.reason).toBe(ThreadClientErrorReason.Unavailable);

    failing = false;
    await act(() => result.current.refresh());
    expect(result.current).toMatchObject({ status: 'ready', error: null });
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2']);
  });

  test('refresh rejects when its request fails, and reports the same error', async () => {
    // Load the first page.
    let failing = false;
    mockThreadsApi(2, { fail: () => failing });
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    // Make the API fail, and refresh.
    failing = true;
    let refreshError: unknown;
    await act(async () => {
      await result.current.refresh().catch((err) => (refreshError = err));
    });

    // The awaiting caller gets the failure, and the hook reports the same error.
    expect(refreshError).toMatchObject({ reason: ThreadListErrorReason.RequestFailed });
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe(refreshError);
  });

  test('a failed loadMore keeps the loaded threads and its cursor, so a retry loads the same page', async () => {
    // Load the first page of 4 threads, 2 per page.
    let failing = false;
    const requests = mockThreadsApi(4, { fail: () => failing });
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    // Make the API fail, and load more: it rejects and reports the error.
    failing = true;
    let loadMoreError: unknown;
    await act(async () => {
      await result.current.loadMore().catch((err) => (loadMoreError = err));
    });
    expect(loadMoreError).toMatchObject({ reason: ThreadListErrorReason.RequestFailed });
    expect(result.current).toMatchObject({ status: 'error', hasMore: true });
    expect(result.current.error).toBe(loadMoreError);

    // The threads already loaded stay on screen.
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2']);

    // Once the API recovers, loading more fetches the page that failed and appends it.
    failing = false;
    requests.length = 0;
    await act(() => result.current.loadMore());
    expect(requests[0].searchParams.get('page.cursor')).toBe('2');
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2', 't3', 't4']);
    expect(result.current).toMatchObject({ status: 'ready', hasMore: false, error: null });
  });

  test('refresh retries setting up the client after the token source recovers', async () => {
    const requests = mockThreadsApi(3);
    let down = true;
    const source = TokenSource.custom(async () => {
      if (down) {
        throw new Error('token service unavailable');
      }
      return { serverUrl: SERVER_URL, participantToken: fakeToken({ sub: 'user-1' }) };
    });
    const { result } = renderHook(() => useThreadList(source, {}));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(requests).toHaveLength(0);
    // The error is CredentialsFailed, caused by the token source's error.
    expect(result.current.error?.reason).toBe(ThreadListErrorReason.CredentialsFailed);
    expect(result.current.error?.cause).toMatchObject({
      reason: ThreadClientErrorReason.CredentialsFailed,
      cause: { message: 'token service unavailable' },
    });

    down = false;
    await act(() => result.current.refresh());
    expect(result.current.status).toBe('ready');
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2', 't3']);
  });

  test('a token source that times out reports error with reason TokenFetchTimedOut', async () => {
    const requests = mockThreadsApi(2);
    // Stand in for a token fetch that ran out of time.
    const timeout = new TokenFetchTimeoutError(15_000);
    const source = TokenSource.custom(async () => {
      throw timeout;
    });
    const { result } = renderHook(() => useThreadList(source, {}));

    // The error says the fetch timed out, and carries the timeout as its cause.
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(requests).toHaveLength(0);
    expect(result.current.error?.reason).toBe(ThreadListErrorReason.TokenFetchTimedOut);
    expect(result.current.error?.cause.cause).toBe(timeout);
  });

  test('page loads wait for the thread operation lock, so a refresh runs after a send that holds it', async () => {
    const requests = mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    requests.length = 0;

    // Stand in for a send that is creating a thread.
    const unlock = await threadOperationLock.lockWrite();
    let refreshed = false;
    act(() => {
      void result.current.refresh().then(() => (refreshed = true));
    });
    // Give a refresh that ignored the lock time to send its request.
    const UNLOCKED_REQUEST_GRACE_MS = 20;
    await new Promise((resolve) => setTimeout(resolve, UNLOCKED_REQUEST_GRACE_MS));
    expect(requests).toHaveLength(0);
    expect(refreshed).toBe(false);

    // The send's thread now exists; the refresh runs and sees it.
    requests.threads.unshift({ threadId: 'tnew', scope: 'user-1' });
    unlock();
    await waitFor(() => expect(refreshed).toBe(true));
    expect(requests).toHaveLength(1);
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['tnew', 't1']);
  });

  test('page loads share the thread operation lock, so they run alongside each other', async () => {
    const requests = mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    requests.length = 0;

    // Stand in for another page load in flight: a refresh doesn't wait for it.
    const unlock = await threadOperationLock.lockRead();
    try {
      await act(() => result.current.refresh());
      expect(requests).toHaveLength(1);
    } finally {
      unlock();
    }
  });

  test('a refresh during the first load replaces it, even when the first load finishes last', async () => {
    // The first request (the first page load) waits to be released; later ones answer at once.
    let releaseFirst = () => {};
    const firstReleased = new Promise<void>((resolve) => (releaseFirst = resolve));
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        const threadId = calls === 1 ? 'stale' : 'fresh';
        if (calls === 1) {
          await firstReleased;
        }
        return new Response(
          JSON.stringify({
            items: [{ threadId, scope: 'user-1' }],
            pageInfo: { nextCursor: '', hasMore: false },
          }),
          { status: 200 },
        );
      }),
    );
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, {}));
    await waitFor(() => expect(calls).toBe(1));

    // Refresh while the first load is still in flight.
    await act(() => result.current.refresh());
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['fresh']);

    // The first load finishing afterwards doesn't overwrite the refreshed list.
    const SETTLE_MS = 20;
    await act(async () => {
      releaseFirst();
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    });
    expect(result.current).toMatchObject({ status: 'ready', error: null });
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['fresh']);
  });

  test('an explicit scope overrides the token identity', async () => {
    // Mount with a scope other than the token's identity.
    const requests = mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { scope: 'team-7', pageSize: 2 }));

    // The list request asked for that scope.
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests[0].searchParams.get('scope')).toBe('team-7');
  });

  test('optimisticPrepend adds a new thread to the top, then fills in its details from the first page', async () => {
    const api = mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2']);

    // A thread starts: the newest in the scope.
    api.threads.unshift({
      threadId: 'tnew',
      scope: 'user-1',
      lastActive: '2026-01-01T00:00:00.000Z',
    });
    api.length = 0;
    act(() => result.current.optimisticPrepend('tnew'));
    // The stub appears at the top immediately (id only).
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['tnew', 't1', 't2']);
    expect(result.current.threads[0].lastActive).toBeNull();

    // Its details come from the list's first page, which the list's token can read; it doesn't
    // ask for the one thread, which that token can't.
    await waitFor(() => expect(result.current.threads[0].lastActive).toBeTruthy());
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['tnew', 't1', 't2']);
    expect(api.map((url) => url.pathname.split('/').pop())).toStrictEqual(['threads']);
  });

  test("optimisticPrepend doesn't add a thread to the list of a query that replaced its own", async () => {
    mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result, rerender } = renderHook(
      ({ scope }: { scope: string }) => useThreadList(source, { scope, pageSize: 2 }),
      { initialProps: { scope: 'user-1' } },
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));

    // Hold the next request (the prepended thread's details); later ones go through.
    const listApi = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let holdNext = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL | string) => {
        if (holdNext) {
          holdNext = false;
          await held;
          return new Response(
            JSON.stringify({
              items: [
                { threadId: 'told', scope: 'user-1', lastActive: '2026-01-01T00:00:00.000Z' },
              ],
              pageInfo: { nextCursor: '', hasMore: false },
            }),
            { status: 200 },
          );
        }
        return listApi(input);
      }),
    );

    act(() => result.current.optimisticPrepend('told'));
    await waitFor(() => expect(holdNext).toBe(false));
    // The app moves to another scope before the details arrive.
    rerender({ scope: 'team-7' });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2']);

    release();
    await act(async () => {
      await held;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2']);
  });

  test('a page load superseded while its client is being set up sends no request', async () => {
    const requests = mockThreadsApi(2);
    // Hold the token fetch, so the first page load waits for its client.
    let releaseToken!: () => void;
    const tokenHeld = new Promise<void>((resolve) => (releaseToken = resolve));
    const source = TokenSource.custom(async () => {
      await tokenHeld;
      return { serverUrl: SERVER_URL, participantToken: fakeToken({ sub: 'user-1' }) };
    });
    const { result, rerender } = renderHook(
      ({ pageSize }: { pageSize: number }) => useThreadList(source, { pageSize }),
      { initialProps: { pageSize: 1 } },
    );
    // Let the first load take the thread operation lock (past its aborted check there), so it is
    // waiting for its client.
    await act(async () => {});

    // A new query supersedes the first load while it waits.
    rerender({ pageSize: 2 });

    // Let the client finish setting up: only the new query's request goes out.
    releaseToken();
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests.map((url) => url.searchParams.get('page.pageSize'))).toStrictEqual(['2']);
  });

  test('unmounting aborts an optimisticPrepend detail fetch still in flight', async () => {
    const api = mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result, unmount } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    api.length = 0;

    // Hold the prepended thread's detail request, and keep its signal.
    let detailSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: URL | string, init?: RequestInit) => {
        detailSignal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      }),
    );
    act(() => result.current.optimisticPrepend('tnew'));
    await waitFor(() => expect(detailSignal).toBeDefined());
    expect(detailSignal!.aborted).toBe(false);

    // Unmounting cancels it.
    unmount();
    expect(detailSignal!.aborted).toBe(true);
  });

  test('optimisticPrepend keeps the stub when the first page does not have the thread', async () => {
    // Load the first page.
    const api = mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    api.length = 0;

    // Prepend a thread the API doesn't list, and let its detail fetch finish.
    act(() => result.current.optimisticPrepend('tmissing'));
    await waitFor(() => expect(api).toHaveLength(1));
    await act(async () => {});

    // The stub stays at the top.
    expect(result.current.threads).toStrictEqual([
      expect.objectContaining({ threadId: 'tmissing' }),
      expect.objectContaining({ threadId: 't1' }),
      expect.objectContaining({ threadId: 't2' }),
    ]);
  });

  test('optimisticPrepend is a no-op when the thread is already listed', async () => {
    const requests = mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    requests.length = 0;

    act(() => result.current.optimisticPrepend('t1'));
    expect(result.current.threads.map((t) => t.threadId)).toStrictEqual(['t1', 't2']);
    // Nothing was fetched for an already-listed thread.
    await act(async () => {});
    expect(requests).toHaveLength(0);
  });
});

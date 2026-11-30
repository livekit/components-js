import { describe, test, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

import { useThreadList } from './useThreadList';
import { configurableSource, identitySource } from './test-utils';

/**
 * Stand in for the Public API's ListThreads over `count` threads (`t1` newest … `tN` oldest), honouring
 * the forward cursor (an offset). The token sources are literal/custom (no network), so the only global
 * fetches recorded here are list requests.
 */
function mockThreadsApi(count: number, options: { fail?: () => boolean } = {}) {
  const requests: Array<URL> = [];
  const threads = Array.from({ length: count }, (_, i) => ({ threadId: `t${i + 1}`, scope: 'user-1' }));

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL | string) => {
      const url = new URL(input.toString());
      requests.push(url);
      if (options.fail?.()) {
        return new Response(JSON.stringify({ code: 14, message: 'unavailable' }), { status: 503 });
      }
      // GET a single thread by id (…/threads/<id>), used by optimisticPrepend.
      const lastSegment = url.pathname.split('/').pop() ?? '';
      if (lastSegment !== 'threads') {
        return new Response(
          JSON.stringify({
            thread: {
              threadId: decodeURIComponent(lastSegment),
              scope: 'user-1',
              lastActive: '2026-01-01T00:00:00.000Z',
            },
          }),
          { status: 200 },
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
  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useThreadList', () => {
  test('loads the first page on mount, defaulting scope to the token identity', async () => {
    const requests = mockThreadsApi(5);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));

    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(result.current.threads.map((t) => t.threadId)).toEqual(['t1', 't2']);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.error).toBeNull();
    expect(requests[0].pathname).toBe('/v0/projects/p_/threads');
    expect(requests[0].searchParams.get('scope')).toBe('user-1');
    expect(requests[0].searchParams.get('page.pageSize')).toBe('2');
  });

  test('loadMore appends the next page until there is nothing more', async () => {
    mockThreadsApi(5);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    let loadMore: Promise<void>;
    act(() => {
      loadMore = result.current.loadMore();
    });
    expect(result.current.status).toBe('loading-more');
    await act(() => loadMore);
    expect(result.current.threads.map((t) => t.threadId)).toEqual(['t1', 't2', 't3', 't4']);
    expect(result.current.hasMore).toBe(true);

    await act(() => result.current.loadMore());
    expect(result.current.threads.map((t) => t.threadId)).toEqual(['t1', 't2', 't3', 't4', 't5']);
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
    expect(result.current.threads.map((t) => t.threadId)).toEqual(['t1', 't2', 't3', 't4']);
    requests.length = 0;

    let refresh: Promise<void>;
    act(() => {
      refresh = result.current.refresh();
    });
    // The current list stays on screen while refreshing.
    expect(result.current.status).toBe('refreshing');
    expect(result.current.threads).toHaveLength(4);
    await act(() => refresh);
    expect(result.current.threads.map((t) => t.threadId)).toEqual(['t1', 't2']);
    expect(result.current).toMatchObject({ status: 'ready', hasMore: true });
    expect(requests).toHaveLength(1);
  });

  test('a failed request reports error, keeps the list, and refresh retries', async () => {
    let failing = true;
    mockThreadsApi(2, { fail: () => failing });
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe('unavailable');

    failing = false;
    await act(() => result.current.refresh());
    expect(result.current).toMatchObject({ status: 'ready', error: null });
    expect(result.current.threads.map((t) => t.threadId)).toEqual(['t1', 't2']);
  });

  test('an explicit scope overrides the token identity', async () => {
    const requests = mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { scope: 'team-7', pageSize: 2 }));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests[0].searchParams.get('scope')).toBe('team-7');
  });

  test('optimisticPrepend adds a new thread to the top, then fills in its details', async () => {
    mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.threads.map((t) => t.threadId)).toEqual(['t1', 't2']);

    act(() => result.current.optimisticPrepend('tnew'));
    // The stub appears at the top immediately (id only).
    expect(result.current.threads.map((t) => t.threadId)).toEqual(['tnew', 't1', 't2']);
    expect(result.current.threads[0].lastActive).toBeUndefined();

    // The background get fills in the details.
    await waitFor(() => expect(result.current.threads[0].lastActive).toBeTruthy());
    expect(result.current.threads.map((t) => t.threadId)).toEqual(['tnew', 't1', 't2']);
  });

  test('optimisticPrepend is a no-op when the thread is already listed', async () => {
    const requests = mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    requests.length = 0;

    act(() => result.current.optimisticPrepend('t1'));
    expect(result.current.threads.map((t) => t.threadId)).toEqual(['t1', 't2']);
    // No get was issued for an already-listed thread.
    await act(async () => {});
    expect(requests).toHaveLength(0);
  });

  test('routes the list request through a CORS proxy when configured', async () => {
    const requests = mockThreadsApi(2);
    const source = identitySource('user-1');
    const { result } = renderHook(() =>
      useThreadList(source, { pageSize: 2, corsProxy: 'https://cors-anywhere.herokuapp.com/' }),
    );

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests[0].href).toMatch(
      /^https:\/\/cors-anywhere\.herokuapp\.com\/https:\/\/beta-api\.livekit\.cloud\/v0\/projects\/p_\/threads/,
    );
  });

  test('errors when no scope is given and the token has no identity', async () => {
    mockThreadsApi(2);
    const source = configurableSource(); // token has neither a thread nor a sub
    const { result } = renderHook(() => useThreadList(source, { pageSize: 2 }));

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error?.message).toMatch(/no `scope`/);
  });
});

import { describe, test, expect } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import * as React from 'react';
import { A2ATransportErrorReason, type A2ATransport } from '../a2a-transport/A2ATransport';
import { useA2ATransport, type UseA2ATransportReturn } from './useA2ATransport';
import type { ThreadTokenSourceFetch } from './useThreadTokenSourceFetch';
import { fakeToken, SERVER_URL } from './test-utils';

/** A token fetch whose token names `threadId` (or no thread when omitted). */
function tokenFetch(threadId?: string): ThreadTokenSourceFetch {
  return async () => ({ serverUrl: SERVER_URL, participantToken: fakeToken({ threadId }) });
}

/** Stand in for the transport establishing a thread from a send's response. */
function establishThread(transport: A2ATransport, threadId: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (transport as any)._threadId = threadId;
}

/** Narrow a build state to `ready`, failing the test if it isn't. */
function expectReady(state: UseA2ATransportReturn) {
  if (state.status !== 'ready') {
    throw new Error(`expected status 'ready', got '${state.status}'`);
  }
  return state;
}

describe('useA2ATransport', () => {
  test("seeds the transport with the token's thread and returns it", async () => {
    // Build from a token that names a thread.
    const fetch = tokenFetch('AT_resume');
    const { result } = renderHook(() => useA2ATransport(fetch, {}));

    // It's loading, with no transport, until the build finishes.
    expect(result.current.status).toBe('loading');
    expect(result.current.a2aTransport).toBeNull();

    // The built transport is on the token's thread, and getTransport() returns it.
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const ready = expectReady(result.current);
    expect(ready.a2aTransport.threadId).toBe('AT_resume');
    expect(ready.tokenThreadId).toBe('AT_resume');
    expect(await result.current.getTransport()).toBe(ready.a2aTransport);
  });

  test("a requested thread wins over the token's thread", async () => {
    // Build from a token that names one thread, while requesting another.
    const fetch = tokenFetch('AT_token');
    const { result } = renderHook(() => useA2ATransport(fetch, { threadId: 'AT_requested' }));

    // The transport is on the requested thread; the token's thread is still reported.
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const ready = expectReady(result.current);
    expect(ready.a2aTransport.threadId).toBe('AT_requested');
    expect(ready.tokenThreadId).toBe('AT_token');
  });

  test('an endpoint-only rebuild keeps the thread the previous transport established', async () => {
    const fetch = tokenFetch();
    const { result, rerender } = renderHook(
      ({ endpoint }: { endpoint: string }) => useA2ATransport(fetch, { endpoint }),
      { initialProps: { endpoint: 'chat' } },
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const first = expectReady(result.current).a2aTransport;
    expect(first.threadId).toBeUndefined();
    establishThread(first, 'AT_started');

    // Only the endpoint changed: the rebuild goes back through `loading`, then a new transport that
    // stays on the established thread.
    rerender({ endpoint: 'chat-v2' }); /* <-- DIFFERENCE: only the endpoint changes */
    expect(result.current.status).toBe('loading');
    expect(result.current.a2aTransport).toBeNull();
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const second = expectReady(result.current);
    expect(second.a2aTransport).not.toBe(first);
    expect(second.a2aTransport.threadId).toBe('AT_started'); /* <-- DIFFERENCE: carried over */
    expect(second.tokenThreadId).toBeNull();
  });

  test('unmounting disconnects every transport the hook built, including ones a rebuild replaced', async () => {
    // Build a transport, then rebuild it for another endpoint.
    const fetch = tokenFetch();
    const { result, rerender, unmount } = renderHook(
      ({ endpoint }: { endpoint: string }) => useA2ATransport(fetch, { endpoint }),
      { initialProps: { endpoint: 'chat' } },
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const first = expectReady(result.current).a2aTransport;
    rerender({ endpoint: 'chat-v2' });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const second = expectReady(result.current).a2aTransport;
    const firstDisconnect = vi.spyOn(first, 'disconnect');
    const secondDisconnect = vi.spyOn(second, 'disconnect');

    // The rebuild left the first one connected (it may still have a send in flight).
    expect(firstDisconnect).not.toHaveBeenCalled();

    // Unmounting disconnects both.
    unmount();
    expect(firstDisconnect).toHaveBeenCalledTimes(1);
    expect(secondDisconnect).toHaveBeenCalledTimes(1);
  });

  test('a rebuild for a new token fetch (a new conversation) does not inherit the established thread', async () => {
    const { result, rerender } = renderHook(
      ({ fetch }: { fetch: ThreadTokenSourceFetch }) => useA2ATransport(fetch, {}),
      { initialProps: { fetch: tokenFetch() } },
    );
    // Build, and establish a thread on the transport.
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const first = expectReady(result.current).a2aTransport;
    establishThread(first, 'AT_started');

    // Rebuild for a new token fetch: a new transport that starts with no thread.
    rerender({ fetch: tokenFetch() }); /* <-- DIFFERENCE: a new token fetch, not only an endpoint */
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const second = expectReady(result.current).a2aTransport;
    expect(second).not.toBe(first);
    expect(second.threadId).toBeUndefined(); /* <-- DIFFERENCE: the thread is not carried over */
  });

  test('a rebuild for a different requested thread does not inherit the established thread', async () => {
    const fetch = tokenFetch();
    const { result, rerender } = renderHook(
      ({ threadId }: { threadId: string | undefined }) => useA2ATransport(fetch, { threadId }),
      { initialProps: { threadId: 'AT_1' as string | undefined } },
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const first = expectReady(result.current).a2aTransport;
    expect(first.threadId).toBe('AT_1');

    // The caller stopped requesting a thread: a fresh conversation, not AT_1.
    rerender({ threadId: undefined }); /* <-- DIFFERENCE: the requested thread changes */
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const second = expectReady(result.current).a2aTransport;
    expect(second).not.toBe(first);
    expect(second.threadId).toBeUndefined(); /* <-- DIFFERENCE: the thread is not carried over */
  });

  test('a failed build surfaces the error and rejects getTransport', async () => {
    // Build from a token fetch that fails.
    const failure = new Error('token refused');
    const fetch: ThreadTokenSourceFetch = async () => {
      throw failure;
    };
    const { result } = renderHook(() => useA2ATransport(fetch, {}));

    // The state reports a CredentialsFailed error, caused by the token fetch's error, with no
    // transport; getTransport() rejects the same way (it retries the failed build, which fails again).
    await waitFor(() => expect(result.current.status).toBe('error'));
    const state = result.current;
    if (state.status !== 'error') {
      throw new Error('unreachable');
    }
    expect(state.error).toMatchObject({
      reason: A2ATransportErrorReason.CredentialsFailed,
      cause: failure,
    });
    expect(state.a2aTransport).toBeNull();
    await expect(state.getTransport()).rejects.toMatchObject({
      reason: A2ATransportErrorReason.CredentialsFailed,
      cause: failure,
    });
  });

  test('getTransport retries a failed build, and reuses a successful one', async () => {
    let down = true;
    let fetches = 0;
    const fetch: ThreadTokenSourceFetch = async () => {
      fetches += 1;
      if (down) {
        throw new Error('token service unavailable');
      }
      return { serverUrl: SERVER_URL, participantToken: fakeToken({ threadId: 'AT_resume' }) };
    };
    const { result } = renderHook(() => useA2ATransport(fetch, {}));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(fetches).toBe(1);

    // Still down: the retry fails too.
    await expect(result.current.getTransport()).rejects.toThrow('token service unavailable');
    expect(fetches).toBe(2);
    await waitFor(() => expect(result.current.status).toBe('error'));

    // Recovered: two concurrent callers share one retry, and the state follows it to ready.
    down = false;
    const [a, b] = await Promise.all([
      result.current.getTransport(),
      result.current.getTransport(),
    ]);
    expect(a).toBe(b);
    expect(fetches).toBe(3);
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(expectReady(result.current).a2aTransport).toBe(a);

    // A successful build is reused, not rebuilt.
    expect(await result.current.getTransport()).toBe(a);
    expect(fetches).toBe(3);
  });

  test('unmounting rejects a getTransport() still waiting for its build', async () => {
    // A token fetch that never finishes.
    const fetch: ThreadTokenSourceFetch = () => new Promise(() => {});
    const { result, unmount } = renderHook(() => useA2ATransport(fetch, {}));
    const pending = result.current.getTransport();

    unmount();
    await expect(pending).rejects.toMatchObject({ reason: A2ATransportErrorReason.Aborted });
  });

  test("getTransport() still works after StrictMode's effect replay (teardown, then setup again)", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const fetch: ThreadTokenSourceFetch = async () => {
      await gate;
      return { serverUrl: SERVER_URL, participantToken: fakeToken({ threadId: 'AT_resume' }) };
    };
    const { result } = renderHook(() => useA2ATransport(fetch, {}), { wrapper: React.StrictMode });
    const pending = result.current.getTransport();
    finish();

    const transport = await pending;
    expect(transport.threadId).toBe('AT_resume');
  });
});

import { describe, test, expect } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { A2ATransport } from '../a2a-transport/A2ATransport';
import { useA2ATransport } from './useA2ATransport';
import type { ThreadTokenSourceFetch } from './useThreadTokenSourceFetch';
import { fakeToken } from './test-utils';

const SERVER_URL = 'wss://example.livekit.cloud';

/** A token fetch whose token names `threadId` (or no thread when omitted). */
function tokenFetch(threadId?: string): ThreadTokenSourceFetch {
  return async () => ({ serverUrl: SERVER_URL, participantToken: fakeToken(threadId) });
}

/** Stand in for the transport establishing a thread from a send's response. */
function establishThread(transport: A2ATransport, threadId: string) {
  (transport as unknown as { _threadId: string })._threadId = threadId;
}

describe('useA2ATransport', () => {
  test("seeds the transport with the token's thread and returns it", async () => {
    const fetch = tokenFetch('AT_resume');
    const { result } = renderHook(() => useA2ATransport(fetch, {}));

    await waitFor(() => expect(result.current.a2aTransport).not.toBeNull());
    expect(result.current.a2aTransport!.threadId).toBe('AT_resume');
    expect(result.current.tokenThreadId).toBe('AT_resume');
    expect(result.current.error).toBeNull();
  });

  test("a requested thread wins over the token's thread", async () => {
    const fetch = tokenFetch('AT_token');
    const { result } = renderHook(() => useA2ATransport(fetch, { threadId: 'AT_requested' }));

    await waitFor(() => expect(result.current.a2aTransport).not.toBeNull());
    expect(result.current.a2aTransport!.threadId).toBe('AT_requested');
    expect(result.current.tokenThreadId).toBe('AT_token');
  });

  test('a rebuild for the same requested thread keeps the thread the previous transport established', async () => {
    const { result, rerender } = renderHook(
      ({ fetch }: { fetch: ThreadTokenSourceFetch }) => useA2ATransport(fetch, {}),
      { initialProps: { fetch: tokenFetch() } },
    );
    await waitFor(() => expect(result.current.a2aTransport).not.toBeNull());
    const first = result.current.a2aTransport!;
    expect(first.threadId).toBeUndefined();
    establishThread(first, 'AT_started');

    // Another fetch option changed: a new transport, still on the established thread.
    rerender({ fetch: tokenFetch() });
    await waitFor(() => expect(result.current.a2aTransport).not.toBe(first));
    await waitFor(() => expect(result.current.a2aTransport).not.toBeNull());
    expect(result.current.a2aTransport!.threadId).toBe('AT_started');
  });

  test('a rebuild for a different requested thread does not inherit the established thread', async () => {
    const fetch = tokenFetch();
    const { result, rerender } = renderHook(
      ({ threadId }: { threadId: string | undefined }) => useA2ATransport(fetch, { threadId }),
      { initialProps: { threadId: 'AT_1' as string | undefined } },
    );
    await waitFor(() => expect(result.current.a2aTransport).not.toBeNull());
    const first = result.current.a2aTransport!;
    expect(first.threadId).toBe('AT_1');

    // The caller stopped requesting a thread: a fresh conversation, not AT_1.
    rerender({ threadId: undefined });
    await waitFor(() => expect(result.current.a2aTransport).not.toBe(first));
    await waitFor(() => expect(result.current.a2aTransport).not.toBeNull());
    expect(result.current.a2aTransport!.threadId).toBeUndefined();
  });

  test('a failed build surfaces the error and rejects getTransport', async () => {
    const failure = new Error('token refused');
    const fetch: ThreadTokenSourceFetch = async () => {
      throw failure;
    };
    const { result } = renderHook(() => useA2ATransport(fetch, {}));

    await waitFor(() => expect(result.current.error).toBe(failure));
    expect(result.current.a2aTransport).toBeNull();
    await expect(result.current.getTransport()).rejects.toBe(failure);
  });
});

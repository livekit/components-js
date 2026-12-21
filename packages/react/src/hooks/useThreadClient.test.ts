import { describe, test, expect } from 'vitest';
import * as React from 'react';
import { renderHook } from '@testing-library/react';
import { ThreadClient, ThreadClientErrorReason } from '../thread-client/ThreadClient';
import { useThreadClient } from './useThreadClient';
import type { ThreadTokenSourceFetch } from './useThreadTokenSourceFetch';
import { fakeToken, SERVER_URL } from './test-utils';

describe('useThreadClient', () => {
  test('a failed build rejects getClient() with its error', async () => {
    // Build from a token fetch that fails.
    const failure = new Error('token refused');
    const fetch: ThreadTokenSourceFetch = async () => {
      throw failure;
    };
    const { result } = renderHook(() => useThreadClient(fetch, {}));

    // A caller waiting for the client gets the failure.
    await expect(result.current.getClient()).rejects.toBe(failure);
  });

  test('getClient() retries a failed build, and reuses a successful one', async () => {
    // Build from a token service that is down.
    let down = true;
    let fetches = 0;
    const fetch: ThreadTokenSourceFetch = async () => {
      fetches += 1;
      if (down) {
        throw new Error('token service unavailable');
      }
      return { serverUrl: SERVER_URL, participantToken: fakeToken({ sub: 'user-1' }) };
    };
    const { result } = renderHook(() => useThreadClient(fetch, {}));
    await expect(result.current.getClient()).rejects.toThrow('token service unavailable');
    expect(fetches).toBe(1);

    // Still down: the retry fails too.
    await expect(result.current.getClient()).rejects.toThrow('token service unavailable');
    expect(fetches).toBe(2);

    // Recovered: two concurrent callers share one retry.
    down = false;
    const [a, b] = await Promise.all([result.current.getClient(), result.current.getClient()]);
    expect(a).toBeInstanceOf(ThreadClient);
    expect(a).toBe(b);
    expect(fetches).toBe(3);

    // A successful build is reused, not rebuilt.
    expect(await result.current.getClient()).toBe(a);
    expect(fetches).toBe(3);
  });

  test('unmounting rejects a getClient() still waiting for its build', async () => {
    // A token fetch that never finishes.
    const fetch: ThreadTokenSourceFetch = () => new Promise(() => {});
    const { result, unmount } = renderHook(() => useThreadClient(fetch, {}));
    const pending = result.current.getClient();

    // Unmounting rejects the waiting caller as aborted.
    unmount();
    await expect(pending).rejects.toMatchObject({ reason: ThreadClientErrorReason.Aborted });
    // A call after unmount fails at once instead of waiting forever.
    await expect(result.current.getClient()).rejects.toMatchObject({
      reason: ThreadClientErrorReason.Aborted,
    });
  });

  test("getClient() still works after StrictMode's effect replay (teardown, then setup again)", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const fetch: ThreadTokenSourceFetch = async () => {
      await gate;
      return { serverUrl: SERVER_URL, participantToken: fakeToken({ sub: 'user-1' }) };
    };
    const { result } = renderHook(() => useThreadClient(fetch, {}), { wrapper: React.StrictMode });
    const pending = result.current.getClient();
    finish();

    await expect(pending).resolves.toBeInstanceOf(ThreadClient);
  });
});

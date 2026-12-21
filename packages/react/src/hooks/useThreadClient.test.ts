import { describe, test, expect } from 'vitest';
import * as React from 'react';
import { renderHook } from '@testing-library/react';
import { ThreadClientErrorReason } from '../thread-client/ThreadClient';
import { useThreadClient } from './useThreadClient';
import type { ThreadTokenSourceFetch } from './useThreadTokenSourceFetch';
import { fakeToken, SERVER_URL } from './test-utils';

describe('useThreadClient', () => {
  test('unmounting rejects a getClient() still waiting for its build', async () => {
    // A token fetch that never finishes.
    const fetch: ThreadTokenSourceFetch = () => new Promise(() => {});
    const { result, unmount } = renderHook(() => useThreadClient(fetch, {}));
    const pending = result.current.getClient();

    unmount();
    await expect(pending).rejects.toMatchObject({ reason: ThreadClientErrorReason.Aborted });
    // A call after unmount fails at once instead of waiting forever.
    await expect(result.current.getClient()).rejects.toMatchObject({
      reason: ThreadClientErrorReason.Aborted,
    });
  });

  test("StrictMode's effect replay doesn't reject a waiting getClient()", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const fetch: ThreadTokenSourceFetch = async () => {
      await gate;
      return { serverUrl: SERVER_URL, participantToken: fakeToken(undefined, 'user-1') };
    };
    const { result } = renderHook(() => useThreadClient(fetch, {}), { wrapper: React.StrictMode });
    const pending = result.current.getClient();
    // Let the replay's deferred cleanup run before the build finishes.
    await Promise.resolve();
    finish();

    await expect(pending).resolves.toBeDefined();
  });
});

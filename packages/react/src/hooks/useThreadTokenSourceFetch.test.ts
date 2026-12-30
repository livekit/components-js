import { describe, test, expect, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { TokenSource } from 'livekit-client';

import { TokenFetchTimeoutError, useThreadTokenSourceFetch } from './useThreadTokenSourceFetch';
import { fakeToken, SERVER_URL } from './test-utils';

describe('useThreadTokenSourceFetch', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('a token source that never responds fails with a TokenFetchTimeoutError', async () => {
    vi.useFakeTimers();
    const source = TokenSource.custom(() => new Promise(() => {}));
    const { result } = renderHook(() => useThreadTokenSourceFetch(source, {}));

    const fetched = result.current();
    const assertion = expect(fetched).rejects.toBeInstanceOf(TokenFetchTimeoutError);
    await vi.advanceTimersByTimeAsync(15_000);
    await assertion;
  });

  test('a token source that responds in time resolves with its credentials', async () => {
    const participantToken = fakeToken({ sub: 'user-1' });
    const source = TokenSource.custom(async () => ({ serverUrl: SERVER_URL, participantToken }));
    const { result } = renderHook(() => useThreadTokenSourceFetch(source, {}));

    await expect(result.current()).resolves.toMatchObject({ participantToken });
  });
});

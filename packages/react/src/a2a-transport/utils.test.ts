import { describe, test, expect, vi, afterEach } from 'vitest';

import { untilAborted } from './utils';

describe('untilAborted', () => {
  const onUnhandled = vi.fn();
  afterEach(() => {
    process.off('unhandledRejection', onUnhandled);
    onUnhandled.mockReset();
  });

  test('does not leave a rejected input unhandled when the signal is already aborted', async () => {
    process.on('unhandledRejection', onUnhandled);
    const controller = new AbortController();
    controller.abort();

    const result = untilAborted(
      Promise.reject(new Error('fetch failed')),
      controller.signal,
      () => new Error('aborted'),
    );

    await expect(result).rejects.toThrow('aborted');
    // Unhandled rejections are reported after the microtask queue drains.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(onUnhandled).not.toHaveBeenCalled();
  });

  test('settles as the input does when the signal never aborts', async () => {
    const controller = new AbortController();
    await expect(
      untilAborted(Promise.resolve(1), controller.signal, () => new Error()),
    ).resolves.toBe(1);
    await expect(
      untilAborted(Promise.reject(new Error('boom')), controller.signal, () => new Error()),
    ).rejects.toThrow('boom');
  });
});

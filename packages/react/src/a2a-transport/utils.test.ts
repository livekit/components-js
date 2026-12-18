import { describe, test, expect, vi, afterEach } from 'vitest';

import { ReadWriteLock, untilAborted } from './utils';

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

describe('ReadWriteLock', () => {
  /** Let every queued promise callback run. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  test('readers hold it at the same time', async () => {
    const lock = new ReadWriteLock();
    const unlockA = await lock.lockRead();
    const unlockB = await lock.lockRead();
    unlockA();
    unlockB();
  });

  test('a writer waits for the readers inside to leave', async () => {
    const lock = new ReadWriteLock();
    const unlockRead = await lock.lockRead();
    let writing = false;
    const write = lock.lockWrite().then((unlock) => {
      writing = true;
      return unlock;
    });

    await settle();
    expect(writing).toBe(false);
    unlockRead();
    (await write)();
    expect(writing).toBe(true);
  });

  test('a reader arriving after a waiting writer queues behind it', async () => {
    const lock = new ReadWriteLock();
    const order: Array<string> = [];
    const unlockFirstRead = await lock.lockRead();
    const write = lock.lockWrite().then((unlock) => {
      order.push('write');
      return unlock;
    });
    const read = lock.lockRead().then((unlock) => {
      order.push('read');
      return unlock;
    });

    await settle();
    expect(order).toEqual([]);
    unlockFirstRead();
    const unlockWrite = await write;
    await settle();
    expect(order).toEqual(['write']);
    unlockWrite();
    (await read)();
    expect(order).toEqual(['write', 'read']);
  });

  test('writers hold it one at a time', async () => {
    const lock = new ReadWriteLock();
    const unlockFirst = await lock.lockWrite();
    let second = false;
    const write = lock.lockWrite().then((unlock) => {
      second = true;
      return unlock;
    });

    await settle();
    expect(second).toBe(false);
    unlockFirst();
    (await write)();
    expect(second).toBe(true);
  });

  test('releasing a read hold twice only counts once', async () => {
    const lock = new ReadWriteLock();
    const unlockA = await lock.lockRead();
    const unlockB = await lock.lockRead();
    unlockA();
    unlockA();
    let writing = false;
    const write = lock.lockWrite().then((unlock) => {
      writing = true;
      return unlock;
    });

    await settle();
    expect(writing).toBe(false);
    unlockB();
    (await write)();
  });
});

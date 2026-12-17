import { describe, test, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  useThreadSendQueue,
  ThreadSendQueueError,
  ThreadSendQueueErrorReason,
} from './useThreadSendQueue';

describe('useThreadSendQueue', () => {
  test('enqueues in order and dequeues FIFO', () => {
    const { result } = renderHook(() => useThreadSendQueue());

    act(() => {
      result.current.enqueueSend('a');
      result.current.enqueueSend('b');
    });
    expect(result.current.queuedSends.map((q) => q.message)).toEqual(['a', 'b']);

    let first: string | undefined;
    act(() => {
      first = result.current.dequeueSend()?.message;
    });
    expect(first).toBe('a');
    expect(result.current.queuedSends.map((q) => q.message)).toEqual(['b']);
  });

  test('clearQueuedSends rejects every entry with reason Cleared and empties the queue', async () => {
    const { result } = renderHook(() => useThreadSendQueue());

    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    act(() => {
      p1 = result.current.enqueueSend('a').internal.completionFuture.promise;
      p2 = result.current.enqueueSend('b').internal.completionFuture.promise;
    });
    expect(result.current.queuedSends.map((q) => q.message)).toEqual(['a', 'b']);

    const r1 = expect(p1).rejects.toMatchObject({
      name: 'ThreadSendQueueError',
      reasonName: 'Cleared',
    });
    const r2 = expect(p2).rejects.toMatchObject({
      name: 'ThreadSendQueueError',
      reasonName: 'Cleared',
    });
    act(() => result.current.clearQueuedSends());
    await r1;
    await r2;
    expect(result.current.queuedSends).toEqual([]);
  });

  test('discardQueuedSend drops one entry and rejects it with reason Discarded', async () => {
    const { result } = renderHook(() => useThreadSendQueue());

    let entryId!: string;
    let discarded!: Promise<unknown>;
    let kept!: Promise<unknown>;
    act(() => {
      const first = result.current.enqueueSend('a');
      entryId = first.id;
      discarded = first.internal.completionFuture.promise;
      kept = result.current.enqueueSend('b').internal.completionFuture.promise;
    });

    const rejection = expect(discarded).rejects.toMatchObject({
      name: 'ThreadSendQueueError',
      reasonName: 'Discarded',
    });
    act(() => result.current.discardQueuedSend(entryId));
    await rejection;
    expect(result.current.queuedSends.map((q) => q.message)).toEqual(['b']);
    // The other entry is untouched.
    void kept;
  });

  test('aborting the signal while queued rejects the entry with reason Aborted and removes it', async () => {
    const { result } = renderHook(() => useThreadSendQueue());

    const controller = new AbortController();
    let aborted!: Promise<unknown>;
    act(() => {
      aborted = result.current.enqueueSend('a', controller.signal).internal.completionFuture
        .promise;
    });
    expect(result.current.queuedSends.map((q) => q.message)).toEqual(['a']);

    const rejection = expect(aborted).rejects.toMatchObject({
      name: 'ThreadSendQueueError',
      reasonName: 'Aborted',
    });
    act(() => controller.abort());
    await rejection;
    expect(result.current.queuedSends).toEqual([]);
  });

  test('a signal already aborted at enqueue time rejects immediately and never enqueues', async () => {
    const { result } = renderHook(() => useThreadSendQueue());

    const controller = new AbortController();
    controller.abort();
    let rejected!: Promise<unknown>;
    act(() => {
      rejected = result.current.enqueueSend('a', controller.signal).internal.completionFuture
        .promise;
    });
    await expect(rejected).rejects.toMatchObject({
      name: 'ThreadSendQueueError',
      reasonName: 'Aborted',
    });
    expect(result.current.queuedSends).toEqual([]);
  });

  test('the pipeline can be claimed once, then only again after release', () => {
    const { result } = renderHook(() => useThreadSendQueue());

    let firstClaim = false;
    let secondClaim = true;
    act(() => {
      firstClaim = result.current.claimSendPipeline();
      secondClaim = result.current.claimSendPipeline();
    });
    expect(firstClaim).toBe(true);
    expect(secondClaim).toBe(false);
    expect(result.current.isSending).toBe(true);

    let reclaim = false;
    act(() => {
      result.current.releaseSendPipeline();
      reclaim = result.current.claimSendPipeline();
    });
    expect(reclaim).toBe(true);
    expect(result.current.isSending).toBe(true);
  });

  test('ThreadSendQueueError carries reason, reasonName, and cause', () => {
    const cause = new Error('boom');
    const err = new ThreadSendQueueError(ThreadSendQueueErrorReason.Aborted, 'canceled', { cause });
    expect(err.reason).toBe(ThreadSendQueueErrorReason.Aborted);
    expect(err.reasonName).toBe('Aborted');
    expect(err.cause).toBe(cause);
    expect(err).toBeInstanceOf(Error);
  });
});

import { describe, test, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useThreadMessageStore, MessagesEvent } from './useThreadMessageStore';
import { ThreadMessageSendError, ThreadMessageSendErrorReason } from './ThreadMessageSendError';
import type { ThreadMessage } from '../thread-client/thread-message';

/** A minimal live text message carrying its text as its payload. */
function msg(id: string, text: string): ThreadMessage {
  return {
    type: 'text',
    id,
    timestamp: Date.now(),
    text,
    role: 'assistant',
    modality: 'text',
    status: 'complete',
  };
}

/** A history item: carries a server-assigned `seq` (and optionally a `partition` / server timestamp). */
function histMsg(
  id: string,
  seq: number | string,
  opts?: { partition?: string; timestamp?: number },
): ThreadMessage {
  return {
    type: 'text',
    id,
    seq,
    timestamp: opts?.timestamp ?? 0,
    text: id,
    role: 'assistant',
    modality: 'text',
    status: 'complete',
    ...(opts?.partition ? { partition: opts.partition } : {}),
  } as ThreadMessage;
}

/** A live message (just-sent chat / streaming reply): no `seq`. */
function liveMsg(id: string): ThreadMessage {
  return {
    type: 'text',
    id,
    timestamp: Date.now(),
    text: id,
    role: 'user',
    modality: 'text',
    status: 'complete',
  } as ThreadMessage;
}

describe('useThreadMessageStore', () => {
  test('upserts and exposes messages', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    act(() => result.current.upsertMessage(msg('a', 'hello')));
    expect(result.current.messages.map((m) => m.id)).toEqual(['a']);
    expect((result.current.messages[0] as { text: string }).text).toBe('hello');
  });

  test('dedups by id and updates in place, preserving first-received order', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    act(() => result.current.upsertMessage(msg('a', 'first')));
    act(() => result.current.upsertMessage(msg('b', 'second')));
    // Update 'a' in place with a NEW object + new content.
    act(() => result.current.upsertMessage(msg('a', 'first-edited')));

    expect(result.current.messages.map((m) => m.id)).toEqual(['a', 'b']); // order unchanged
    expect((result.current.messages[0] as { text: string }).text).toBe('first-edited');
    expect(result.current.messages).toHaveLength(2);
  });

  test('equality short-circuit: re-upserting the same reference does not re-render or re-emit', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    const received: string[] = [];
    result.current.emitter.on(MessagesEvent.MessageReceived, (m) => received.push(m.id));

    act(() => result.current.upsertMessage(msg('a', 'hello')));
    const snapshotRef = result.current.messages;
    // Upsert the exact stored reference back in.
    act(() => result.current.upsertMessages([result.current.messages[0]]));

    expect(result.current.messages).toBe(snapshotRef); // same array reference => no commit
    expect(received).toEqual(['a']); // emitted exactly once
  });

  test('emits MessageReceived exactly once per id', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    const spy = vi.fn();
    result.current.emitter.on(MessagesEvent.MessageReceived, spy);

    act(() => result.current.upsertMessage(msg('a', 'v1')));
    act(() => result.current.upsertMessage(msg('a', 'v2'))); // update-in-place, not a new id
    act(() => result.current.upsertMessage(msg('b', 'v1')));

    expect(spy).toHaveBeenCalledTimes(2); // 'a' and 'b', not three times
  });

  test('clear() empties the store', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    act(() => result.current.upsertMessages([msg('a', 'x'), msg('b', 'y')]));
    expect(result.current.messages).toHaveLength(2);
    act(() => result.current.clear());
    expect(result.current.messages).toEqual([]);
  });

  test('operation callbacks are stable across renders', () => {
    const { result, rerender } = renderHook(() => useThreadMessageStore());
    const first = {
      upsertMessage: result.current.upsertMessage,
      upsertMessages: result.current.upsertMessages,
      prependMessages: result.current.prependMessages,
      replaceMessages: result.current.replaceMessages,
      clear: result.current.clear,
      emitter: result.current.emitter,
    };
    act(() => result.current.upsertMessage(msg('a', 'x'))); // force a state change + re-render
    rerender();
    expect(result.current.upsertMessage).toBe(first.upsertMessage);
    expect(result.current.upsertMessages).toBe(first.upsertMessages);
    expect(result.current.prependMessages).toBe(first.prependMessages);
    expect(result.current.replaceMessages).toBe(first.replaceMessages);
    expect(result.current.clear).toBe(first.clear);
    expect(result.current.emitter).toBe(first.emitter);
  });

  test('prependMessages inserts older messages ahead of existing ones, in their given order', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    act(() => result.current.upsertMessages([msg('live-1', 'x'), msg('live-2', 'y')]));
    act(() => result.current.prependMessages([msg('old-3', 'a'), msg('old-4', 'b')]));
    act(() => result.current.prependMessages([msg('old-1', 'c'), msg('old-2', 'd')]));
    // A live message arriving afterwards still lands at the end.
    act(() => result.current.upsertMessage(msg('live-3', 'z')));

    expect(result.current.messages.map((m) => m.id)).toEqual([
      'old-1',
      'old-2',
      'old-3',
      'old-4',
      'live-1',
      'live-2',
      'live-3',
    ]);
  });

  test('prependMessages updates an already-present id in place, keeping its position', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    act(() => result.current.upsertMessages([msg('a', 'x'), msg('b', 'y')]));
    act(() => result.current.prependMessages([msg('old', 'o'), msg('b', 'y-edited')]));

    expect(result.current.messages.map((m) => m.id)).toEqual(['old', 'a', 'b']);
    expect((result.current.messages[2] as { text: string }).text).toBe('y-edited');
  });

  test('replaceMessages swaps the contents and only emits for never-seen ids', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    const received: string[] = [];
    result.current.emitter.on(MessagesEvent.MessageReceived, (m) => received.push(m.id));

    act(() => result.current.upsertMessages([msg('a', 'x'), msg('b', 'y')]));
    act(() => result.current.replaceMessages([msg('b', 'y2'), msg('c', 'z'), msg('a', 'x2')]));

    expect(result.current.messages.map((m) => m.id)).toEqual(['b', 'c', 'a']);
    expect(received).toEqual(['a', 'b', 'c']);

    act(() => result.current.replaceMessages([]));
    expect(result.current.messages).toEqual([]);
  });

  test('orders history messages by server seq, regardless of insertion order', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    // Insert out of seq order; the stored order follows `seq`, not arrival.
    act(() => result.current.upsertMessages([histMsg('c', 3), histMsg('a', 1), histMsg('b', 2)]));
    expect(result.current.messages.map((m) => m.id)).toEqual(['a', 'b', 'c']);
  });

  test('compares seq as an int64 past Number.MAX_SAFE_INTEGER', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    const big = '9007199254740993'; // MAX_SAFE_INTEGER (…991) + 2
    const bigger = '9007199254740994';
    act(() => result.current.upsertMessages([histMsg('y', bigger), histMsg('x', big)]));
    expect(result.current.messages.map((m) => m.id)).toEqual(['x', 'y']);
  });

  test('history sorts ahead of live messages', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    act(() => result.current.upsertMessage(liveMsg('live')));
    act(() => result.current.upsertMessages([histMsg('h1', 1), histMsg('h2', 2)]));
    expect(result.current.messages.map((m) => m.id)).toEqual(['h1', 'h2', 'live']);
  });

  test('a message reorders from its arrival slot to its seq slot once it gains a seq (gap 34)', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    // Seen live, so ordered by arrival.
    act(() => result.current.upsertMessages([liveMsg('a'), liveMsg('b'), liveMsg('c')]));
    expect(result.current.messages.map((m) => m.id)).toEqual(['a', 'b', 'c']);
    // A refresh re-fetches them as history with seqs in the opposite order; seq now governs, with no
    // dependence on when each was first received.
    act(() => result.current.replaceMessages([histMsg('c', 1), histMsg('b', 2), histMsg('a', 3)]));
    expect(result.current.messages.map((m) => m.id)).toEqual(['c', 'b', 'a']);
  });

  test('messages without seq keep first-received ordering (the PR #1229 workaround)', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    act(() => result.current.upsertMessage(liveMsg('first')));
    act(() => result.current.upsertMessage(liveMsg('second')));
    act(() => result.current.upsertMessage(liveMsg('third')));
    expect(result.current.messages.map((m) => m.id)).toEqual(['first', 'second', 'third']);
  });

  test('history in different partitions falls back to server timestamp', () => {
    const { result } = renderHook(() => useThreadMessageStore());
    act(() =>
      result.current.upsertMessages([
        histMsg('p2', 1, { partition: 'B', timestamp: 200 }),
        histMsg('p1', 5, { partition: 'A', timestamp: 100 }),
      ]),
    );
    // seq alone would order p2(1) before p1(5), but seq isn't comparable across partitions, so the
    // server timestamps decide: p1(100) before p2(200).
    expect(result.current.messages.map((m) => m.id)).toEqual(['p1', 'p2']);
  });

  test('clearQueuedSends rejects and removes every queued send', async () => {
    const { result } = renderHook(() => useThreadMessageStore());

    const cancelError = () =>
      new ThreadMessageSendError(ThreadMessageSendErrorReason.Canceled, 'canceled');
    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    act(() => {
      p1 = result.current.enqueueSend('a', undefined, cancelError).internal.completionFuture.promise;
      p2 = result.current.enqueueSend('b', undefined, cancelError).internal.completionFuture.promise;
    });
    expect(result.current.queuedSends.map((q) => q.message)).toEqual(['a', 'b']);

    const r1 = expect(p1).rejects.toThrow(/switched/);
    const r2 = expect(p2).rejects.toThrow(/switched/);
    act(() =>
      result.current.clearQueuedSends(
        new ThreadMessageSendError(
          ThreadMessageSendErrorReason.ThreadSwitched,
          'The thread was switched.',
        ),
      ),
    );
    await r1;
    await r2;
    expect(result.current.queuedSends).toEqual([]);
  });
});

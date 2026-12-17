import * as React from 'react';
import { Future } from '@livekit/components-core';
import type { ThreadMessage } from '../thread-client/thread-message';

/**
 * Why a queued send was rejected by the queue itself (before it ever started sending). A
 * {@link ThreadSendQueueError}'s `reason`; `reasonName` is the matching key. `useThreadMessages`
 * catches these and re-raises them as a `ThreadMessageSendError` (with the queue error as `cause`), so
 * callers of `send()` never see this type directly.
 * @beta
 */
export enum ThreadSendQueueErrorReason {
  /** `discardQueuedSend` dropped the entry (e.g. a UI "x" on a queued message). */
  Discarded = 0,
  /** The entry's `signal` aborted while it was still queued. */
  Aborted = 1,
  /** The queue was cleared (the thread was switched) before the entry was sent. */
  Cleared = 2,
}

/**
 * The error a queued send's future rejects with when the queue drops it before it starts sending.
 * Generic over `Reason` so a caller that knows the reason can narrow it (optional — defaults to the
 * full union), following livekit-client's reasoned-error convention.
 * @beta
 */
export class ThreadSendQueueError<
  Reason extends ThreadSendQueueErrorReason = ThreadSendQueueErrorReason,
> extends Error {
  readonly reason: Reason;
  readonly reasonName: string;

  constructor(reason: Reason, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ThreadSendQueueError';
    this.reason = reason;
    this.reasonName = ThreadSendQueueErrorReason[reason];
  }
}

/**
 * A message waiting to be sent, held in {@link ThreadSendQueue.queuedSends}. A queued send exists only
 * while it is still waiting: once it starts sending it is removed from the queue (and its user message
 * enters the message store). Its `internal.completionFuture.promise` is what the queued `send()` call
 * returned — it resolves with the sent message, or rejects if the send is discarded, canceled, or fails.
 * @beta
 */
export type QueuedSend = {
  /** Identifies this queued entry (NOT the eventual message id); pass it to `discardQueuedSend`. */
  id: string;
  /** The text that will be sent. */
  message: string;
  internal: {
    completionFuture: Future<ThreadMessage, Error>;
    /** The abort signal the caller passed to `send`, carried through so the drain can honor it when this
     * entry is sent. Aborting it while queued discards the entry (rejecting its future). */
    signal?: AbortSignal;
    /** Removes the while-queued abort listener; called when the entry leaves the queue. */
    abortCleanup?: () => void;
  };
};

/**
 * The thread's send queue and pipeline, shared by every `useThreadMessages` of the thread so they drain
 * in order. It owns only the queue of not-yet-sent messages and the in-progress flag; it knows nothing
 * about the message store or the messaging layer's error types.
 * @beta
 */
export type ThreadSendQueue = {
  /**
   * Messages queued behind an in-flight send, oldest first — each one still waiting to be sent (a send
   * started while another was already in progress). They are drained one at a time by
   * `useThreadMessages().send()`; an entry leaves the queue the moment it starts sending.
   */
  queuedSends: Array<QueuedSend>;

  /**
   * Append a message to {@link queuedSends} and return the created entry (whose
   * `internal.completionFuture.promise` the queued `send()` returns). If `signal` aborts while the entry
   * is still queued, it is dropped and rejects with a `ThreadSendQueueError` (reason `Aborted`).
   * @internal
   */
  enqueueSend: (message: string, signal?: AbortSignal) => QueuedSend;

  /**
   * Remove and return the oldest queued send (FIFO), or `undefined` if the queue is empty. Called by the
   * drain loop as it starts sending each entry; it does not settle the entry's future (the sender does).
   * @internal
   */
  dequeueSend: () => QueuedSend | undefined;

  /**
   * Drop a still-queued send by its entry id and reject its `completionFuture` with a
   * `ThreadSendQueueError` (reason `Discarded`). No-op if the id is not in the queue (e.g. it already
   * started sending). Intended for a UI "x" on a queued message.
   */
  discardQueuedSend: (id: string) => void;

  /**
   * Is a send in progress on this thread? True from the first send until the whole queue has drained.
   * Shared by every `useThreadMessages` of the thread, so they all see the same sends.
   */
  isSending: boolean;

  /**
   * Take the thread's send pipeline if it is free, so the caller sends now and then drains the queue.
   * Returns false if a send is already in progress, in which case the caller queues instead.
   * Synchronous, so two sends in the same tick can't both take it.
   * @internal
   */
  claimSendPipeline: () => boolean;

  /**
   * Hand back the send pipeline once the queue has drained.
   * @internal
   */
  releaseSendPipeline: () => void;

  /**
   * Drop every queued send, rejecting each one's `completionFuture` with a `ThreadSendQueueError`
   * (reason `Cleared`). Used when the thread is switched, so pending sends for the old thread don't
   * drain against the new one.
   * @internal
   */
  clearQueuedSends: () => void;
};

/**
 * Internal hook used by `useThread` to own the thread's send queue and pipeline, independently of the
 * message store. Every `useThreadMessages` of the thread shares one queue, so sends drain in order.
 * @internal
 */
export function useThreadSendQueue(): ThreadSendQueue {
  // The send queue. The ref is the synchronous source of truth (so enqueue/dequeue decisions in the
  // same tick are consistent, independent of React's async state); the state mirror drives rendering.
  const [queuedSends, setQueuedSends] = React.useState<Array<QueuedSend>>([]);
  const queuedSendsRef = React.useRef<Array<QueuedSend>>([]);
  const commitQueue = React.useCallback((next: Array<QueuedSend>) => {
    queuedSendsRef.current = next;
    setQueuedSends(next);
  }, []);

  // Remove an entry from the queue by id (running its abort-listener cleanup), returning it.
  const removeQueuedById = React.useCallback(
    (id: string): QueuedSend | undefined => {
      const entry = queuedSendsRef.current.find((e) => e.id === id);
      if (!entry) {
        return undefined;
      }
      entry.internal.abortCleanup?.();
      commitQueue(queuedSendsRef.current.filter((e) => e.id !== id));
      return entry;
    },
    [commitQueue],
  );

  const enqueueSend = React.useCallback(
    (message: string, signal?: AbortSignal): QueuedSend => {
      const entry: QueuedSend = {
        id: crypto.randomUUID(),
        message,
        internal: { completionFuture: new Future<ThreadMessage, Error>(), signal },
      };

      // Aborting the signal while the entry is still queued discards it (and rejects its future), so a
      // queued message can be canceled before it ever starts sending.
      if (signal) {
        const abortError = () =>
          new ThreadSendQueueError(
            ThreadSendQueueErrorReason.Aborted,
            'The message was canceled before it was sent.',
            { cause: signal.reason },
          );
        if (signal.aborted) {
          // Already aborted → never enqueue it; reject right away.
          entry.internal.completionFuture.reject?.(abortError());
          return entry;
        }
        const onAbort = () => {
          const removed = removeQueuedById(entry.id);
          removed?.internal.completionFuture.reject?.(abortError());
        };
        signal.addEventListener('abort', onAbort);
        entry.internal.abortCleanup = () => signal.removeEventListener('abort', onAbort);
      }

      commitQueue([...queuedSendsRef.current, entry]);
      return entry;
    },
    [commitQueue, removeQueuedById],
  );

  const dequeueSend = React.useCallback((): QueuedSend | undefined => {
    const [first, ...rest] = queuedSendsRef.current;
    if (!first) {
      return undefined;
    }
    // The entry is about to start sending, so the in-flight path (via its `signal`) owns cancellation
    // now — drop the while-queued listener.
    first.internal.abortCleanup?.();
    commitQueue(rest);
    return first;
  }, [commitQueue]);

  const discardQueuedSend = React.useCallback(
    (id: string) => {
      const entry = removeQueuedById(id);
      entry?.internal.completionFuture.reject?.(
        new ThreadSendQueueError(
          ThreadSendQueueErrorReason.Discarded,
          'The queued message was discarded before it was sent.',
        ),
      );
    },
    [removeQueuedById],
  );

  const clearQueuedSends = React.useCallback(() => {
    const entries = queuedSendsRef.current;
    if (entries.length === 0) {
      return;
    }
    commitQueue([]);
    for (const entry of entries) {
      entry.internal.abortCleanup?.();
      entry.internal.completionFuture.reject?.(
        new ThreadSendQueueError(
          ThreadSendQueueErrorReason.Cleared,
          'The queued message was dropped because the thread was switched.',
        ),
      );
    }
  }, [commitQueue]);

  // The send pipeline: whether a send is in progress. The ref decides synchronously (React state is
  // stale across same-tick sends); `isSending` mirrors it for rendering.
  const [isSending, setIsSending] = React.useState(false);
  const sendPipelineActiveRef = React.useRef(false);
  const claimSendPipeline = React.useCallback(() => {
    if (sendPipelineActiveRef.current) {
      return false;
    }
    sendPipelineActiveRef.current = true;
    setIsSending(true);
    return true;
  }, []);
  const releaseSendPipeline = React.useCallback(() => {
    sendPipelineActiveRef.current = false;
    setIsSending(false);
  }, []);

  return React.useMemo(
    () => ({
      queuedSends,
      enqueueSend,
      dequeueSend,
      discardQueuedSend,
      isSending,
      claimSendPipeline,
      releaseSendPipeline,
      clearQueuedSends,
    }),
    [
      queuedSends,
      enqueueSend,
      dequeueSend,
      discardQueuedSend,
      isSending,
      claimSendPipeline,
      releaseSendPipeline,
      clearQueuedSends,
    ],
  );
}

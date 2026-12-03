import * as React from 'react';
import type TypedEventEmitter from 'typed-emitter';
import { EventEmitter } from 'events';
import { ReceivedMessage, ReceivedChatMessage } from '@livekit/components-core';

import { Future } from '../future';
import { ThreadMessageSendError } from './ThreadMessageSendError';

/**
 * A message waiting to be sent, held in {@link ThreadMessageStore.queuedSends}. A queued send exists
 * only while it is still waiting: once it starts sending it is removed from the queue (and its user
 * message enters `messages`). Its `internal.completionFuture.promise` is what the queued `send()` call
 * returned — it resolves with the sent message, or rejects if the send is discarded or fails.
 * @beta
 */
export type QueuedSend = {
  /** Identifies this queued entry (NOT the eventual message id); pass it to `discardQueuedSend`. */
  id: string;
  /** The text that will be sent. */
  message: string;
  internal: {
    completionFuture: Future<ReceivedChatMessage>;
    /** The abort signal the caller passed to `send`, carried through so the drain can honor it when this
     * entry is sent. Aborting it while queued discards the entry (rejecting its future). */
    signal?: AbortSignal;
    /** Builds the error the entry rejects with when its signal aborts while it is still queued. */
    cancelError?: () => ThreadMessageSendError;
    /** Removes the while-queued abort listener; called when the entry leaves the queue. */
    abortCleanup?: () => void;
  };
};

/** The rejection used when a still-queued send's signal is aborted and no `cancelError` was given. */
function queuedAbortError(): ThreadMessageSendError {
  return new ThreadMessageSendError('canceled', 'The message was canceled before it was sent.');
}

/** @beta */
export enum MessagesEvent {
  /**
   * Emits when a new message is received from a participant
   * args: (message: ReceivedMessage)
   */
  MessageReceived = 'messageReceived',
}

/** @beta */
export type MessagesCallbacks = {
  [MessagesEvent.MessageReceived]: (message: ReceivedMessage) => void;
};

/**
 * The shared, mode-independent message store owned by a thread.
 *
 * Both the call (voice transcriptions) and text message branches write into this one store, so that
 * starting or ending a call, reconnecting, or remounting the consuming component does NOT clear the
 * accumulated messages. It is exposed on `UseThreadReturn['internal']`.
 * @beta
 */
export type ThreadMessageStore = {
  /** The accumulated messages, sorted by the time they were first received. */
  messages: Array<ReceivedMessage>;

  /** Insert a message, or update it in place if one with the same id already exists. */
  upsertMessage: (message: ReceivedMessage) => void;

  /** Upsert many messages in a single state commit (used by the rtc derive effect). */
  upsertMessages: (messages: Array<ReceivedMessage>) => void;

  /**
   * Insert older messages (given oldest first) ahead of everything already in the store, e.g. a page of
   * history. A message whose id is already present is updated in place and keeps its position.
   */
  prependMessages: (messages: Array<ReceivedMessage>) => void;

  /**
   * Replace the store's contents with `messages` (given oldest first), e.g. after re-fetching history.
   * MessageReceived only fires for ids the store has never seen.
   */
  replaceMessages: (messages: Array<ReceivedMessage>) => void;

  /** Remove the messages with these ids (no-op for ids not present), e.g. to roll back a canceled turn. */
  removeMessages: (ids: Array<ReceivedMessage['id']>) => void;

  /** Remove all accumulated messages. */
  clear: () => void;

  /**
   * Messages queued behind an in-flight send, oldest first — each one still waiting to be sent (a send
   * started while another was already in progress). They are drained one at a time by
   * `useThreadMessages().send()`; an entry leaves the queue the moment it starts sending.
   */
  queuedSends: Array<QueuedSend>;

  /**
   * Append a message to {@link queuedSends} and return the created entry (whose
   * `internal.completionFuture.promise` the queued `send()` returns). If `signal` aborts while the
   * entry is still queued, it is dropped and rejects with `cancelError()`. Used by `useThreadMessages`.
   * @internal
   */
  enqueueSend: (
    message: string,
    signal?: AbortSignal,
    cancelError?: () => ThreadMessageSendError,
  ) => QueuedSend;

  /**
   * Remove and return the oldest queued send (FIFO), or `undefined` if the queue is empty. Called by the
   * drain loop as it starts sending each entry; it does not settle the entry's future (the sender does).
   * @internal
   */
  dequeueSend: () => QueuedSend | undefined;

  /**
   * Drop a still-queued send by its entry id and reject its `completionFuture` with a
   * {@link ThreadMessageSendError} whose reason is `discarded`. No-op if the id is not in the queue
   * (e.g. it already started sending). Intended for a UI "x" on a queued message.
   */
  discardQueuedSend: (id: string) => void;

  /**
   * Is a send in progress on this thread? True from the first send until the whole queue has drained.
   * Shared by every `useThreadMessages` of the thread, so they all see the same sends.
   */
  isSending: boolean;

  /**
   * Take the thread's send pipeline if it is free, so the caller sends now and then drains the
   * queue. Returns false if a send is already in progress, in which case the caller queues instead.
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
   * Drop every queued send, rejecting each one's `completionFuture` with `error`. Used when the thread
   * is switched, so pending sends for the old thread don't drain against the new one.
   * @internal
   */
  clearQueuedSends: (error: Error) => void;

  /** Fires `MessagesEvent.MessageReceived` once per message, at the single write point. */
  emitter: TypedEventEmitter<MessagesCallbacks>;
};

/** Record `id` as seen; returns true the first time it is seen. */
function markSeen(seen: Set<ReceivedMessage['id']>, id: ReceivedMessage['id']) {
  if (seen.has(id)) {
    return false;
  }
  seen.add(id);
  return true;
}

/**
 * Internal hook used by `useThread` to own the thread's message state. Modeled on
 * `useAgentTimeoutIdStore`: it returns a stable set of operations plus a snapshot of the state, which
 * `useThread` places on `internal` so every mode and every consumer shares one instance.
 * @internal
 */
export function useThreadMessageStore(
  /** The thread's partition, given to live messages that don't name one; null to leave them be. */
  partition: string | null = null,
): ThreadMessageStore {
  // The canonical collection, keyed by message id.
  const messagesMapRef = React.useRef(new Map<ReceivedMessage['id'], ReceivedMessage>());
  // The time each id was first seen, so ordering is stable as messages update in place.
  const firstReceivedTimeMapRef = React.useRef(new Map<ReceivedMessage['id'], Date>());
  // Ids we have already emitted a MessageReceived for, so we never re-emit on remount.
  const seenIdsRef = React.useRef(new Set<ReceivedMessage['id']>());

  const emitter = React.useMemo(
    () => new EventEmitter() as TypedEventEmitter<MessagesCallbacks>,
    [],
  );

  const [messages, setMessages] = React.useState<Array<ReceivedMessage>>([]);

  // Publish the map as a list sorted by first-received time, then emit MessageReceived for the ids
  // seen for the first time in this commit.
  const commit = React.useCallback(
    (newlySeenIds: Array<ReceivedMessage['id']>) => {
      const map = messagesMapRef.current;
      const firstReceived = firstReceivedTimeMapRef.current;

      const sorted = Array.from(map.values()).sort((a, b) => {
        const aFirst = firstReceived.get(a.id);
        const bFirst = firstReceived.get(b.id);
        if (typeof aFirst === 'undefined' || typeof bFirst === 'undefined') {
          return 0;
        }
        return aFirst.getTime() - bFirst.getTime();
      });
      setMessages(sorted);

      for (const id of newlySeenIds) {
        const message = map.get(id);
        if (message) {
          emitter.emit(MessagesEvent.MessageReceived, message);
        }
      }
    },
    [emitter],
  );

  // Messages that arrive live (sent, streamed back, or transcribed during a call) are in the
  // thread's partition but don't say so; history's do. Each is given it once, and the copy is kept
  // for as long as the original is, so an unchanged message stays reference-equal (see below).
  const partitionRef = React.useRef(partition);
  partitionRef.current = partition;
  const stampedRef = React.useRef(new WeakMap<ReceivedMessage, ReceivedMessage>());
  const withPartition = React.useCallback((message: ReceivedMessage): ReceivedMessage => {
    const current = partitionRef.current;
    if (current === null || message.partition !== undefined) {
      return message;
    }
    const cached = stampedRef.current.get(message);
    if (cached?.partition === current) {
      return cached;
    }
    const stamped = { ...message, partition: current };
    stampedRef.current.set(message, stamped);
    return stamped;
  }, []);

  const upsertMessages = React.useCallback(
    (incoming: Array<ReceivedMessage>) => {
      const map = messagesMapRef.current;
      const firstReceived = firstReceivedTimeMapRef.current;
      const now = new Date();

      let changed = false;
      const newlySeenIds: Array<ReceivedMessage['id']> = [];

      for (const original of incoming) {
        const message = withPartition(original);
        // Reference-equal to what we already hold => nothing to do. This is the equality
        // short-circuit that keeps the rtc derive effect from causing redundant renders: memoized
        // transcription/chat objects keep their reference until their content actually changes.
        if (map.get(message.id) === message) {
          continue;
        }
        map.set(message.id, message);
        changed = true;
        if (!firstReceived.has(message.id)) {
          firstReceived.set(message.id, now);
        }
        if (markSeen(seenIdsRef.current, message.id)) {
          newlySeenIds.push(message.id);
        }
      }

      if (!changed) {
        return;
      }
      commit(newlySeenIds);
    },
    [commit, withPartition],
  );

  const prependMessages = React.useCallback(
    (incoming: Array<ReceivedMessage>) => {
      const map = messagesMapRef.current;
      const firstReceived = firstReceivedTimeMapRef.current;

      // New ids get first-received times just before the store's earliest, keeping their given order.
      const newMessages = incoming.filter((message) => !map.has(message.id));
      let earliest = Date.now();
      for (const time of firstReceived.values()) {
        earliest = Math.min(earliest, time.getTime());
      }
      newMessages.forEach((message, index) => {
        firstReceived.set(message.id, new Date(earliest - (newMessages.length - index)));
      });

      let changed = false;
      const newlySeenIds: Array<ReceivedMessage['id']> = [];
      for (const message of incoming) {
        if (map.get(message.id) === message) {
          continue;
        }
        map.set(message.id, message);
        changed = true;
        if (markSeen(seenIdsRef.current, message.id)) {
          newlySeenIds.push(message.id);
        }
      }

      if (!changed) {
        return;
      }
      commit(newlySeenIds);
    },
    [commit],
  );

  const replaceMessages = React.useCallback(
    (incoming: Array<ReceivedMessage>) => {
      const map = messagesMapRef.current;
      const firstReceived = firstReceivedTimeMapRef.current;
      map.clear();
      firstReceived.clear();

      // Strictly increasing first-received times, so the given order is the stored order.
      const base = Date.now() - incoming.length;
      const newlySeenIds: Array<ReceivedMessage['id']> = [];
      incoming.forEach((message, index) => {
        map.set(message.id, message);
        firstReceived.set(message.id, new Date(base + index));
        if (markSeen(seenIdsRef.current, message.id)) {
          newlySeenIds.push(message.id);
        }
      });
      commit(newlySeenIds);
    },
    [commit],
  );

  const upsertMessage = React.useCallback(
    (message: ReceivedMessage) => upsertMessages([message]),
    [upsertMessages],
  );

  const removeMessages = React.useCallback(
    (ids: Array<ReceivedMessage['id']>) => {
      const map = messagesMapRef.current;
      const firstReceived = firstReceivedTimeMapRef.current;
      let changed = false;
      for (const id of ids) {
        if (map.delete(id)) {
          firstReceived.delete(id);
          // Forget it was seen, so a later message reusing the id still emits MessageReceived.
          seenIdsRef.current.delete(id);
          changed = true;
        }
      }
      if (!changed) {
        return;
      }
      // Re-publish the (now smaller) sorted list; nothing is newly seen by a removal.
      commit([]);
    },
    [commit],
  );

  const clear = React.useCallback(() => {
    if (messagesMapRef.current.size === 0) {
      return;
    }
    messagesMapRef.current.clear();
    firstReceivedTimeMapRef.current.clear();
    seenIdsRef.current.clear();
    setMessages([]);
  }, []);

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
    (
      message: string,
      signal?: AbortSignal,
      cancelError?: () => ThreadMessageSendError,
    ): QueuedSend => {
      const entry: QueuedSend = {
        id: crypto.randomUUID(),
        message,
        internal: { completionFuture: new Future<ReceivedChatMessage>(), signal, cancelError },
      };
      const toCancelError = cancelError ?? queuedAbortError;

      // Aborting the signal while the entry is still queued discards it (and rejects its future), so a
      // queued message can be canceled before it ever starts sending.
      if (signal) {
        if (signal.aborted) {
          // Already aborted → never enqueue it; reject right away.
          entry.internal.completionFuture.reject?.(toCancelError());
          return entry;
        }
        const onAbort = () => {
          const removed = removeQueuedById(entry.id);
          removed?.internal.completionFuture.reject?.(toCancelError());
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
        new ThreadMessageSendError(
          'discarded',
          'The queued message was discarded before it was sent.',
        ),
      );
    },
    [removeQueuedById],
  );

  const clearQueuedSends = React.useCallback(
    (error: Error) => {
      const entries = queuedSendsRef.current;
      if (entries.length === 0) {
        return;
      }
      commitQueue([]);
      for (const entry of entries) {
        entry.internal.abortCleanup?.();
        entry.internal.completionFuture.reject?.(error);
      }
    },
    [commitQueue],
  );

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
      messages,
      upsertMessage,
      upsertMessages,
      prependMessages,
      replaceMessages,
      removeMessages,
      clear,
      queuedSends,
      enqueueSend,
      dequeueSend,
      discardQueuedSend,
      isSending,
      claimSendPipeline,
      releaseSendPipeline,
      clearQueuedSends,
      emitter,
    }),
    [
      messages,
      upsertMessage,
      upsertMessages,
      prependMessages,
      replaceMessages,
      removeMessages,
      clear,
      queuedSends,
      enqueueSend,
      dequeueSend,
      discardQueuedSend,
      isSending,
      claimSendPipeline,
      releaseSendPipeline,
      clearQueuedSends,
      emitter,
    ],
  );
}

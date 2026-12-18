import * as React from 'react';
import type TypedEventEmitter from 'typed-emitter';
import { EventEmitter } from 'events';
import type { ThreadMessage } from '../thread-client/thread-message';

/** @beta */
export enum MessagesEvent {
  /**
   * Emits when a new message is received from a participant
   * args: (message: ThreadMessage)
   */
  MessageReceived = 'messageReceived',
}

/** @beta */
export type MessagesCallbacks = {
  [MessagesEvent.MessageReceived]: (message: ThreadMessage) => void;
};

/**
 * The shared message store owned by a thread.
 *
 * Every `useThreadMessages` of the thread writes into this one store, so remounting a consuming
 * component does NOT clear the accumulated messages. It is exposed on `UseThreadReturn['internal']`.
 * @beta
 */
export type ThreadMessageStore = {
  /** The accumulated messages, sorted by the time they were first received. */
  messages: Array<ThreadMessage>;

  /** Insert a message, or update it in place if one with the same id already exists. */
  upsertMessage: (message: ThreadMessage) => void;

  /** Upsert many messages in a single state commit (used by the rtc derive effect). */
  upsertMessages: (messages: Array<ThreadMessage>) => void;

  /**
   * Insert older messages (given oldest first) ahead of everything already in the store, e.g. a page of
   * history. A message whose id is already present is updated in place and keeps its position.
   */
  prependMessages: (messages: Array<ThreadMessage>) => void;

  /**
   * Replace the store's contents with `messages` (given oldest first), e.g. after re-fetching history.
   * MessageReceived only fires for ids the store has never seen.
   */
  replaceMessages: (messages: Array<ThreadMessage>) => void;

  /** Remove the messages with these ids (no-op for ids not present), e.g. to roll back a canceled turn. */
  removeMessages: (ids: Array<ThreadMessage['id']>) => void;

  /** Remove all accumulated messages. */
  clear: () => void;

  /** Fires `MessagesEvent.MessageReceived` once per message, at the single write point. */
  emitter: TypedEventEmitter<MessagesCallbacks>;
};

/** Record `id` as seen; returns true the first time it is seen. */
function markSeen(seen: Set<ThreadMessage['id']>, id: ThreadMessage['id']) {
  if (seen.has(id)) {
    return false;
  }
  seen.add(id);
  return true;
}

/** Compare two A2A sequence numbers (int64, so they may arrive as decimal strings) via BigInt, so a
 * value past `Number.MAX_SAFE_INTEGER` still orders correctly. Falls back to a numeric compare if a
 * value isn't a valid integer (it always should be for a real `seq`). */
function compareSeq(a: number | string, b: number | string): number {
  try {
    const an = BigInt(a);
    const bn = BigInt(b);
    if (an < bn) {
      return -1;
    }
    if (an > bn) {
      return 1;
    }
    return 0;
  } catch {
    return Number(a) - Number(b);
  }
}

/**
 * Order two thread messages.
 *
 * History items carry a server-assigned, monotonic, per-partition sequence number (`seq`); live
 * messages (a just-sent chat message, a streaming reply) do NOT. We order by the best signal
 * available:
 *
 * - Both have `seq` and share a `partition` → compare `seq`: the canonical server order.
 * - Both have `seq` but in different partitions → `seq` isn't comparable across partitions, so compare
 *   the server-assigned `timestamp` (both are server clocks, so mutually comparable), then `id`.
 * - Either lacks `seq` → fall back to the time each was first received (see below). History (has `seq`)
 *   sorts before live (no `seq`), since loaded history is always older than what arrives live.
 *
 * The first-received fallback for live messages is deliberate (PR #1229): a live transcript is
 * timestamped by the server while a live chat message is timestamped by the client, and on some
 * platforms (e.g. React Native) those clocks drift enough that the messages' own `timestamp`s can't be
 * compared. Ordering live messages by when the client first saw them sidesteps that. `seq` — which did
 * not exist on the message type when #1229 was written — is the canonical server order #1229 wanted,
 * and it exists on exactly the (history) messages this matters for, so we use it there and keep the
 * arrival-time workaround only where it's still needed.
 */
function compareThreadMessages(
  a: ThreadMessage,
  b: ThreadMessage,
  firstReceived: Map<ThreadMessage['id'], Date>,
): number {
  const aHasSeq = typeof a.seq !== 'undefined';
  const bHasSeq = typeof b.seq !== 'undefined';

  if (aHasSeq && bHasSeq) {
    if (a.partition === b.partition) {
      return compareSeq(a.seq!, b.seq!);
    }
    if (a.timestamp !== b.timestamp) {
      return a.timestamp - b.timestamp;
    }
    if (a.id < b.id) {
      return -1;
    }
    if (a.id > b.id) {
      return 1;
    }
    return 0;
  }

  // History (has seq) sorts ahead of live (no seq).
  if (aHasSeq !== bHasSeq) {
    return aHasSeq ? -1 : 1;
  }

  // Both are live: order by when each was first received (the #1229 clock-drift workaround).
  const aFirst = firstReceived.get(a.id);
  const bFirst = firstReceived.get(b.id);
  if (typeof aFirst === 'undefined' || typeof bFirst === 'undefined') {
    return 0;
  }
  return aFirst.getTime() - bFirst.getTime();
}

/**
 * Internal hook used by `useThread` to own the thread's message state. Modeled on
 * `useAgentTimeoutIdStore`: it returns a stable set of operations plus a snapshot of the state, which
 * `useThread` places on `internal` so every mode and every consumer shares one instance.
 * @internal
 */
export function useThreadMessageStore(): ThreadMessageStore {
  // The canonical collection, keyed by message id.
  const messagesMapRef = React.useRef(new Map<ThreadMessage['id'], ThreadMessage>());
  // The time each id was first seen, so ordering is stable as messages update in place.
  const firstReceivedTimeMapRef = React.useRef(new Map<ThreadMessage['id'], Date>());
  // Ids we have already emitted a MessageReceived for, so we never re-emit on remount.
  const seenIdsRef = React.useRef(new Set<ThreadMessage['id']>());

  const emitter = React.useMemo(
    () => new EventEmitter() as TypedEventEmitter<MessagesCallbacks>,
    [],
  );

  const [messages, setMessages] = React.useState<Array<ThreadMessage>>([]);

  // Publish the map as a sorted list (history by server `seq`, live messages by first-received time —
  // see `compareThreadMessages`), then emit MessageReceived for the ids seen for the first time here.
  const commit = React.useCallback(
    (newlySeenIds: Array<ThreadMessage['id']>) => {
      const map = messagesMapRef.current;
      const firstReceived = firstReceivedTimeMapRef.current;

      const sorted = Array.from(map.values()).sort((a, b) =>
        compareThreadMessages(a, b, firstReceived),
      );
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

  const upsertMessages = React.useCallback(
    (incoming: Array<ThreadMessage>) => {
      const map = messagesMapRef.current;
      const firstReceived = firstReceivedTimeMapRef.current;
      const now = new Date();

      let changed = false;
      const newlySeenIds: Array<ThreadMessage['id']> = [];

      for (const message of incoming) {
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
    [commit],
  );

  const prependMessages = React.useCallback(
    (incoming: Array<ThreadMessage>) => {
      const map = messagesMapRef.current;
      const firstReceived = firstReceivedTimeMapRef.current;

      // New ids get first-received times just before the store's earliest, keeping their given order.
      // (For history items this is only a fallback: they carry `seq`, which drives their order.)
      const newMessages = incoming.filter((message) => !map.has(message.id));
      let earliest = Date.now();
      for (const time of firstReceived.values()) {
        earliest = Math.min(earliest, time.getTime());
      }
      for (let index = 0; index < newMessages.length; index += 1) {
        const message = newMessages[index];
        firstReceived.set(message.id, new Date(earliest - (newMessages.length - index)));
      }

      let changed = false;
      const newlySeenIds: Array<ThreadMessage['id']> = [];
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
    (incoming: Array<ThreadMessage>) => {
      const map = messagesMapRef.current;
      const firstReceived = firstReceivedTimeMapRef.current;
      map.clear();
      firstReceived.clear();

      // Strictly increasing first-received times, so the given order is the stored order.
      const base = Date.now() - incoming.length;
      const newlySeenIds: Array<ThreadMessage['id']> = [];
      for (let index = 0; index < incoming.length; index += 1) {
        const message = incoming[index];
        map.set(message.id, message);
        firstReceived.set(message.id, new Date(base + index));
        if (markSeen(seenIdsRef.current, message.id)) {
          newlySeenIds.push(message.id);
        }
      }
      commit(newlySeenIds);
    },
    [commit],
  );

  const upsertMessage = React.useCallback(
    (message: ThreadMessage) => upsertMessages([message]),
    [upsertMessages],
  );

  const removeMessages = React.useCallback(
    (ids: Array<ThreadMessage['id']>) => {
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

  return React.useMemo(
    () => ({
      messages,
      upsertMessage,
      upsertMessages,
      prependMessages,
      replaceMessages,
      removeMessages,
      clear,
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
      emitter,
    ],
  );
}

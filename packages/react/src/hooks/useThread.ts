import * as React from 'react';
import type TypedEventEmitter from 'typed-emitter';
import {
  Room,
  TokenSourceConfigurable,
  type TokenSourceFixed,
  type TokenSourceFetchOptions,
} from 'livekit-client';
import { EventEmitter } from 'events';

import type { A2ATransport, A2ATransportError } from '../a2a-transport/A2ATransport';
import { useEvents } from './useEvents';
import { TokenFetchTimeoutError, useThreadTokenSourceFetch } from './useThreadTokenSourceFetch';
import { useA2ATransport } from './useA2ATransport';
import { useThreadMessageStore, type ThreadMessageStore } from './useThreadMessageStore';
import { useThreadSendQueue, type ThreadSendQueue } from './useThreadSendQueue';
import {
  useThreadHistoryManager,
  DEFAULT_THREAD_HISTORY_PAGE_SIZE,
  type ThreadHistory,
} from './useThreadHistoryManager';

/** The partition an agent's entry points use when they don't set a `partition_key`. */
const DEFAULT_PARTITION = 'default';

/** @beta */
export enum ThreadEvent {
  /** Emits once the transport establishes a thread id (A2A `contextId`). args: (threadId: string) */
  ThreadStarted = 'threadStarted',
}

/** @beta */
export enum ThreadErrorReason {
  /** A thread action was canceled because the app switched to another thread, or closed this one. */
  Aborted = 0,
  /** A fixed token source issued a token that names no thread, so there is no thread to resume. */
  NoThreadInFixedToken = 1,
  /**
   * The thread's credentials couldn't be fetched or decoded: the token source failed (for example, its
   * endpoint refused to mint a token for this user or thread), or returned a token that couldn't be
   * decoded. `cause` is the `CredentialsFailed` `A2ATransportError`, whose own `cause` is the token
   * source's error.
   */
  CredentialsFailed = 2,
  /**
   * The token source didn't respond in time. `cause` is the `CredentialsFailed` `A2ATransportError`,
   * whose own `cause` is the {@link TokenFetchTimeoutError}.
   */
  TokenFetchTimedOut = 3,
}

/**
 * An error from {@link useThread}: its `error` when `status` is `error`, or the abort reason of a
 * canceled thread action. A lower-level error that caused it is on `cause`.
 * @beta
 */
export class ThreadError<Reason extends ThreadErrorReason = ThreadErrorReason> extends Error {
  readonly reason: Reason;
  readonly reasonName: string;
  declare readonly cause: Reason extends
    ThreadErrorReason.CredentialsFailed | ThreadErrorReason.TokenFetchTimedOut
    ? A2ATransportError
    : undefined;

  constructor(reason: Reason, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ThreadError';
    this.reason = reason;
    this.reasonName = ThreadErrorReason[reason];
  }

  /** A thread action was canceled because the thread was switched or closed. */
  static aborted(message: string): ThreadError<ThreadErrorReason.Aborted> {
    return new ThreadError(ThreadErrorReason.Aborted, message);
  }

  /** A fixed token source issued a token that names no thread. */
  static noThreadInFixedToken(): ThreadError<ThreadErrorReason.NoThreadInFixedToken> {
    return new ThreadError(
      ThreadErrorReason.NoThreadInFixedToken,
      'useThread: the fixed token source issued a token with no thread id. Bake a thread id into ' +
        'the token (RoomAgentDispatch.thread_id), or use a configurable token source to create one.',
    );
  }

  /** The thread's credentials couldn't be fetched or decoded. */
  static credentialsFailed(
    cause: A2ATransportError,
  ): ThreadError<ThreadErrorReason.CredentialsFailed> {
    return new ThreadError(ThreadErrorReason.CredentialsFailed, `useThread: ${cause.message}`, {
      cause,
    });
  }

  /** The token source didn't respond in time. */
  static tokenFetchTimedOut(
    cause: A2ATransportError,
  ): ThreadError<ThreadErrorReason.TokenFetchTimedOut> {
    return new ThreadError(ThreadErrorReason.TokenFetchTimedOut, `useThread: ${cause.message}`, {
      cause,
    });
  }
}

/** @beta */
export type ThreadCallbacks = {
  [ThreadEvent.ThreadStarted]: (threadId: string) => void;
};

/**
 * The agent's text-turn lifecycle for the current send, driven by `useThreadMessages().send()`:
 * `idle` between turns, then `task-submitted` → `task-working`, and `task-input-required` when the
 * agent asks for more input.
 * @beta
 */
export type ThreadTextAgentState =
  'idle' | 'task-submitted' | 'task-working' | 'task-input-required';

/**
 * The thread's readiness lifecycle. A thread has no persistent socket (text is request/response per
 * turn), so this is not a connection state:
 *   - `loading`: the initial credentials are being fetched and decoded for the thread id (`useThread`
 *     always does this on mount; the token is the source of truth for which thread this is).
 *   - `ready`: ready to send and receive.
 *   - `error`: the credentials couldn't be fetched or decoded (e.g. the token source refused the
 *     thread, or a fixed token carries no thread id). The error is on `error`; show a recoverable
 *     message rather than crashing. See `UseThreadReturn`'s `error` variant.
 * @beta
 */
export type ThreadStatus = UseThreadReturn['status'];

type ThreadStateCommon = {
  /** The active conversation/thread id (A2A `contextId`), or null before one is established. */
  threadId: string | null;

  internal: {
    /** Fires `ThreadEvent.ThreadStarted` when the transport first establishes a thread id. */
    emitter: TypedEventEmitter<ThreadCallbacks>;
    tokenSource: TokenSourceConfigurable | TokenSourceFixed;
    /**
     * The current thread-action abort signal. A thread action (such as a send) ties its work to it, so
     * switching threads cancels the old thread's in-flight action by aborting it. Read it at call time
     * (it is replaced on navigation).
     */
    getThreadActionSignal: () => AbortSignal;
    /**
     * A disconnected placeholder `Room`, so `useAgent` can run its room-derived hooks for a call-less,
     * text-only thread. A never-connected room yields no remote participants and no tracks, exactly as
     * text mode wants.
     */
    room: Room;
    /**
     * Resolve the thread's A2A text transport: the current instance, or — while one is being (re)built
     * from freshly fetched credentials — the next one. The transport is built asynchronously (its server
     * url comes from a token fetch), so a consumer that needs it awaits this rather than reading
     * `a2aTransport`, which is null during that window.
     */
    getTransport: () => Promise<A2ATransport>;
    /** The shared, per-thread message store every `useThreadMessages` of the thread reads and writes. */
    messageStore: ThreadMessageStore;
    /** The shared, per-thread send queue and pipeline every `useThreadMessages` of the thread drains. */
    sendQueue: ThreadSendQueue;
    /**
     * Register a history consumer (a mounted `useThreadMessages`), incrementing the consumer count. The
     * first registration opts the thread into its lazy latest-page load; `useThread` alone never fetches.
     * Pair every call with `unregisterHistoryConsumer` on unmount.
     */
    registerHistoryConsumer: () => void;
    /** Unregister a history consumer (a `useThreadMessages` unmounting), decrementing the count. */
    unregisterHistoryConsumer: () => void;
    /** Whether any `useThreadMessages` is currently registered as a history consumer. */
    hasHistoryConsumer: boolean;
    /**
     * The thread's history paging, shared by every `useThreadMessages` so they don't fight. Nothing is
     * fetched until a `useThreadMessages` mounts.
     */
    history: ThreadHistory;
    /** The shared text-turn lifecycle, driven by `useThreadMessages().send()`. */
    textAgentState: ThreadTextAgentState;
    setTextAgentState: (state: ThreadTextAgentState) => void;
    /**
     * What the agent last said it's doing on the current text turn (a `working` status update, such as
     * "Checking the calendar."), or null. Cleared once the answer starts and when the turn ends.
     */
    textAgentTaskStatus: string | null;
    setTextAgentTaskStatus: (status: string | null) => void;
    /** The reason the last text turn failed, or null. Cleared at the start of the next send. */
    textAgentFailureReason: string | null;
    setTextAgentFailureReason: (reason: string | null) => void;
  };
};

/** The transport is being built (the first load, or a rebuild after the credentials change). */
type ThreadStateLoading = ThreadStateCommon & {
  status: 'loading';
  a2aTransport: null;
  error: null;
};
/** The transport is built and the thread is ready to send and receive. */
type ThreadStateReady = ThreadStateCommon & {
  status: 'ready';
  a2aTransport: A2ATransport;
  error: null;
};
/**
 * The thread can't be used. `a2aTransport` is null if the transport build failed, and set if it was
 * built but the thread couldn't be resolved (a fixed token with no thread id).
 */
type ThreadStateError = ThreadStateCommon & {
  status: 'error';
  a2aTransport: A2ATransport | null;
  error: ThreadError;
};

/**
 * The A2A text transport this thread sends and receives chat over. It is built asynchronously from
 * freshly fetched credentials, so it is null while a build is in flight (the first load, or a rebuild
 * after the credentials change) and non-null once `status` is `ready`. Await `internal.getTransport` to
 * get it without racing the build.
 * @beta
 */
export type UseThreadReturn = ThreadStateLoading | ThreadStateReady | ThreadStateError;

/** @internal */
export function isUseThreadReturn(value: unknown): value is UseThreadReturn {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    'a2aTransport' in value &&
    'internal' in value &&
    !('room' in value)
  );
}

type UseThreadCommonOptions = {
  /**
   * The name of the agent's text endpoint (`a2a_session(endpoint=...)`), such as `chat`. Text
   * messages go to it, not the data channel. It is found under the agent and deployment the thread's
   * token names: its agent dispatch (`agentName`, `deployment`) or its `agentEndpoint` grant. Required
   * to send text; a voice-only thread can leave it out.
   */
  textEndpoint?: string;

  /** How thread history is fetched. Shared by every `useThreadMessages` of the thread. */
  history?: {
    /**
     * Items fetched per page: the latest page first, then older pages on demand. Defaults to 100;
     * 0 disables history fetching. Every item kind counts (text, tool calls, handoffs, …).
     */
    pageSize?: number;
    /**
     * The partition of the thread that history is read from: the `partition_key` of the agent's text
     * endpoint. Defaults to `'default'`, the agent's own default; `null` reads every partition.
     */
    partition?: string | null;
  };
};

/**
 * With a configurable token source, pass `threadId` (part of `TokenSourceFetchOptions`) to resume an
 * existing thread; it is baked into the minted token's agent dispatch. Omit it to let the agent create
 * a new thread on the first message. Either way, `useThread` reads the thread id back out of the issued
 * token, so the token is the single source of truth.
 * @beta
 */
export type UseThreadConfigurableOptions = UseThreadCommonOptions & TokenSourceFetchOptions;
/**
 * A fixed token source carries its thread id inside the token it issues (there are no fetch options to
 * pass), so there is no `threadId` option here. `useThread` decodes the token to resolve the thread, and
 * settles to `status: 'error'` (a `ThreadError` with reason `NoThreadInFixedToken`) if the token has
 * none — creating a new thread with a fixed source is the caller's job.
 * @beta
 */
export type UseThreadFixedOptions = UseThreadCommonOptions;

/**
 * A Thread is a durable conversation with an agent (one A2A `contextId` / `AT_…` thread). It owns the
 * A2A text transport, the thread id, and the thread's readiness lifecycle.
 * @beta
 */
export function useThread(
  tokenSource: TokenSourceConfigurable,
  options?: UseThreadConfigurableOptions,
): UseThreadReturn;
/**
 * A Thread is a durable conversation with an agent (one A2A `contextId` / `AT_…` thread). It owns the
 * A2A text transport, the thread id, and the thread's readiness lifecycle.
 * @beta
 */
export function useThread(
  tokenSource: TokenSourceFixed,
  options?: UseThreadFixedOptions,
): UseThreadReturn;
export function useThread(
  tokenSource: TokenSourceConfigurable | TokenSourceFixed,
  options: UseThreadConfigurableOptions | UseThreadFixedOptions = {},
): UseThreadReturn {
  // `textEndpoint`/`history` are thread concerns; strip them so they never reach the token fetch
  // options (a token source refuses unknown ones). `threadId` is intentionally left in
  // `unstableRestOptions`: for a configurable source it is a valid `TokenSourceFetchOptions` key and
  // flows to the fetch so the minted token carries the thread.
  const { textEndpoint, history: historyOptions, ...unstableRestOptions } = options;
  const historyPartition =
    historyOptions?.partition === undefined ? DEFAULT_PARTITION : historyOptions.partition;
  const historyPageSize = historyOptions?.pageSize ?? DEFAULT_THREAD_HISTORY_PAGE_SIZE;

  // The thread id is null until it is established: resolved by decoding the issued token on mount (see
  // the transport build below), or — for a configurable source that created a new thread — assigned by
  // the transport on the first message. The public surface exposes `string | null`.
  const [threadId, setThreadId] = React.useState<string | null>(null);

  // The shared, per-thread message store every `useThreadMessages` reads and writes.
  const messageStore = useThreadMessageStore();

  // The shared, per-thread send queue and pipeline (independent of the message store).
  const sendQueue = useThreadSendQueue();

  // A per-thread "action" abort controller. A thread action (such as a send) ties its signal to this
  // one, so switching threads can cancel the old thread's in-flight action by aborting it. The reset
  // effect below replaces it on navigation. Read through a getter so an action always binds to the
  // current controller.
  const threadActionControllerRef = React.useRef(new AbortController());
  const getThreadActionSignal = React.useCallback(
    () => threadActionControllerRef.current.signal,
    [],
  );

  const emitter = React.useMemo(() => new EventEmitter() as TypedEventEmitter<ThreadCallbacks>, []);

  // A disconnected placeholder room, so `useAgent` (which runs unconditional room-derived hooks) works
  // for a text-only thread.
  const room = React.useMemo(() => new Room(), []);
  React.useEffect(() => {
    return () => {
      room.disconnect();
    };
  }, [room]);

  // The thread id the caller explicitly asked to resume (a configurable source's `threadId` fetch
  // option), or undefined. It is authoritative: it wins over the established state below, so changing it
  // switches threads (and rebuilds the transport, re-decoding the token). A fixed source has no such
  // option (undefined).
  const requestedThreadId = (unstableRestOptions as TokenSourceFetchOptions).threadId;

  // A single fetch over the token source, fed with the latest token fetch options. Its identity changes
  // only when the source or a fetch-option leaf changes, so the transport below rebuilds exactly then.
  const tokenSourceFetch = useThreadTokenSourceFetch(tokenSource, unstableRestOptions);

  // Changing the token source or any of its fetch options starts a new conversation: the token they mint
  // decides which thread this is. The one exception is "promotion": after the first send creates a
  // thread, an app that shows it asks for that same thread id, which changes the fetch options but not
  // the conversation.
  const isPromotion = typeof requestedThreadId !== 'undefined' && requestedThreadId === threadId;

  // On a new conversation, forget the thread established in the old one (decoded from its token, or
  // created by its first send). Otherwise `currentThreadId` below would keep advertising it until the
  // new token is decoded — or forever, if the new token names no thread. This adjusts state during
  // render (React's "store info from previous renders" pattern).
  // (`tokenSourceFetch` is a function, so it is wrapped: `useState` would call a bare one.)
  const [previousTokenSourceFetch, setPreviousTokenSourceFetch] = React.useState(
    () => tokenSourceFetch,
  );
  if (previousTokenSourceFetch !== tokenSourceFetch) {
    setPreviousTokenSourceFetch(() => tokenSourceFetch);
    if (!isPromotion) {
      setThreadId(null);
    }
  }

  // The thread this hook is on: the one the caller asked for, from the moment it asks, or else the one
  // established so far (decoded from the token, or created by the first send). The token, the text
  // transport and the public `threadId` all follow it, so they switch threads together, in the same
  // render.
  const currentThreadId = requestedThreadId ?? threadId;

  // The A2A text transport, built asynchronously from the fetched credentials (its server url is only
  // known after the fetch). `a2aTransport` is the current instance (null while a build is in flight);
  // `getTransport` resolves with the current or next one.
  // The token is the single source of truth for which thread this is: building the transport fetches
  // it (eagerly, on mount — which also pre-caches the credential for the first send), decodes it, and
  // seeds the transport with the requested thread, else the one the token names. Pass only the
  // requested thread, not `currentThreadId`: the latter changes when `threadStarted` establishes a
  // thread, which must not rebuild the transport mid-send. `requestedThreadId` is part of the fetch
  // options, so a change to it already rebuilds via `tokenSourceFetch`.
  const transport = useA2ATransport(tokenSourceFetch, {
    endpoint: textEndpoint,
    threadId: requestedThreadId,
  });
  const { a2aTransport, getTransport } = transport;

  // Each completed build resumes the thread its token names (React's "store info from previous renders"
  // pattern, keyed on the built transport). A token that names no thread leaves `threadId` as-is: a
  // configurable source creates a new thread on the first message, surfaced later via `threadStarted`.
  const [previousBuiltTransport, setPreviousBuiltTransport] = React.useState<A2ATransport | null>(
    null,
  );
  if (transport.status === 'ready' && transport.a2aTransport !== previousBuiltTransport) {
    setPreviousBuiltTransport(transport.a2aTransport);
    if (transport.tokenThreadId) {
      setThreadId(transport.tokenThreadId);
    }
  }

  // The shared text-turn lifecycle, driven by `useThreadMessages().send()`, plus the task status and
  // failure reason a turn can set. Kept here so every `useThreadMessages` of the thread sees the same.
  const [textAgentState, setTextAgentState] = React.useState<ThreadTextAgentState>('idle');
  const [textAgentTaskStatus, setTextAgentTaskStatus] = React.useState<string | null>(null);
  const [textAgentFailureReason, setTextAgentFailureReason] = React.useState<string | null>(null);

  // History is lazy: it loads only once a `useThreadMessages` mounts and registers as a consumer. Track
  // the live consumer count by reference so history is "wanted" exactly while at least one is mounted;
  // `hasHistoryConsumer` (count > 0) is what gates the load path.
  const [historyConsumerCount, setHistoryConsumerCount] = React.useState(0);
  const registerHistoryConsumer = React.useCallback(() => {
    setHistoryConsumerCount((count) => count + 1);
  }, []);
  const unregisterHistoryConsumer = React.useCallback(() => {
    setHistoryConsumerCount((count) => count - 1);
  }, []);
  const hasHistoryConsumer = React.useMemo(() => historyConsumerCount > 0, [historyConsumerCount]);

  // History paging, shared by every `useThreadMessages`. It also owns the transcript's lifecycle across
  // thread switches (a switch drops the previous thread's messages).
  const history = useThreadHistoryManager({
    threadId: currentThreadId,
    getTransport,
    messageStore,
    pageSize: historyPageSize,
    // A thread's items are keyed by partition (the endpoint's `partition_key`), not by the dispatch
    // `agentName`: the frontdesk example's `dentist` agent writes partition `frontend`.
    partition: historyPartition,
    enabled: hasHistoryConsumer,
  });
  const { onThreadStarted } = history;

  useEvents(
    a2aTransport,
    'threadStarted',
    (newThreadId: string) => {
      // The first send created this thread, so there is no older history to fetch.
      onThreadStarted(newThreadId);
      setThreadId(newThreadId);
      emitter.emit(ThreadEvent.ThreadStarted, newThreadId);
    },
    [emitter, onThreadStarted],
  );

  // A fixed token source with no thread baked in can't resolve a thread, and — unlike a configurable
  // source — can't create one, so its build surfaces as `status: 'error'`. Created once per build, so the
  // error keeps its identity across renders.
  const fixedTokenWithoutThreadError = React.useMemo(() => {
    if (
      transport.status !== 'ready' ||
      transport.tokenThreadId !== null ||
      tokenSource instanceof TokenSourceConfigurable
    ) {
      return null;
    }
    return ThreadError.noThreadInFixedToken();
  }, [transport, tokenSource]);

  // Cancel the old conversation's pending actions when it changes (see `isPromotion` above for what
  // counts), so they do not leak into the new one. Keyed on `tokenSourceFetch` — the same input that
  // rebuilds the transport — and NOT on `threadId` state, so creating a thread on the first send
  // (`threadStarted` sets `threadId` without changing the fetch) does not cancel the create flow. Nothing
  // happens on the initial mount (nothing to cancel yet).
  // Compares the fetch each setup saw rather than counting setups: StrictMode replays the effect with
  // the same fetch, which is not navigation.
  const { clear: clearSendQueue } = sendQueue;
  const actionTokenSourceFetchRef = React.useRef(tokenSourceFetch);
  React.useEffect(() => {
    if (actionTokenSourceFetchRef.current === tokenSourceFetch) {
      return;
    }
    actionTokenSourceFetchRef.current = tokenSourceFetch;
    if (isPromotion) {
      return;
    }
    threadActionControllerRef.current.abort(ThreadError.aborted('The thread was switched.'));
    threadActionControllerRef.current = new AbortController();
    // Drop any sends still queued for the old thread. The queue rejects them with its own
    // `ThreadSendQueueError` (reason `Cleared`), which `useThreadMessages` surfaces as a
    // `ThreadMessageSendError` (reason `ThreadSwitched`).
    clearSendQueue();
    // `isPromotion` changing alone re-runs this, but the fetch is unchanged, so it returns early: only a
    // change of conversation is navigation. `clearSendQueue` is stable.
  }, [tokenSourceFetch, isPromotion, clearSendQueue]);

  // Cancel any pending action when the thread unmounts: nothing is left to receive its result. A fresh
  // controller is handed out in case the component comes back (StrictMode's effect replay tears down
  // and sets up again on mount), so a child capturing the signal in its own replayed setup gets a live
  // one.
  React.useEffect(
    () => () => {
      threadActionControllerRef.current.abort(ThreadError.aborted('The thread was closed.'));
      threadActionControllerRef.current = new AbortController();
    },
    [],
  );

  const internal = React.useMemo(
    () => ({
      emitter,
      tokenSource,
      getThreadActionSignal,
      room,
      getTransport,
      messageStore,
      sendQueue,
      registerHistoryConsumer,
      unregisterHistoryConsumer,
      hasHistoryConsumer,
      history,
      textAgentState,
      setTextAgentState,
      textAgentTaskStatus,
      setTextAgentTaskStatus,
      textAgentFailureReason,
      setTextAgentFailureReason,
    }),
    [
      emitter,
      tokenSource,
      getThreadActionSignal,
      room,
      getTransport,
      messageStore,
      sendQueue,
      registerHistoryConsumer,
      unregisterHistoryConsumer,
      hasHistoryConsumer,
      history,
      textAgentState,
      textAgentTaskStatus,
      textAgentFailureReason,
    ],
  );

  const result = React.useMemo((): UseThreadReturn => {
    const common: ThreadStateCommon = {
      threadId: currentThreadId,
      internal,
    };

    switch (transport.status) {
      case 'loading':
        return { ...common, status: 'loading', a2aTransport: null, error: null };
      case 'error': {
        // The build failed fetching or decoding the credentials.
        const error =
          transport.error.cause instanceof TokenFetchTimeoutError
            ? ThreadError.tokenFetchTimedOut(transport.error)
            : ThreadError.credentialsFailed(transport.error);
        return { ...common, status: 'error', a2aTransport: null, error };
      }
      case 'ready':
        // The build decoded the token: `ready`, unless it named no thread a fixed source can use.
        if (fixedTokenWithoutThreadError) {
          return {
            ...common,
            status: 'error',
            a2aTransport: transport.a2aTransport,
            error: fixedTokenWithoutThreadError,
          };
        }
        return { ...common, status: 'ready', a2aTransport: transport.a2aTransport, error: null };
      default: {
        // Fails to compile if a new build status is added but not mapped above.
        const unhandled: never = transport;
        throw new Error(`Unhandled transport build status: ${JSON.stringify(unhandled)}`);
      }
    }
  }, [transport, currentThreadId, internal, fixedTokenWithoutThreadError]);

  return result;
}

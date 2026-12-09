import * as React from 'react';
import type TypedEventEmitter from 'typed-emitter';
import {
  ConnectionState,
  Room,
  TokenSourceConfigurable,
  TokenSourceFixed,
  TokenSourceFetchOptions,
  areTokenSourceFetchOptionsEqual,
  decodeTokenPayload,
  type TokenSourceResponseObject,
} from 'livekit-client';
import { EventEmitter } from 'events';

import { TextTransport } from '../text-transport/TextTransport';
import { useThreadMessageStore, type ThreadMessageStore } from './useThreadMessageStore';
import { useEvents } from './useEvents';
import { ThreadMessageSendError } from './ThreadMessageSendError';
import {
  useThreadHistory,
  DEFAULT_THREAD_HISTORY_PAGE_SIZE,
  type ThreadHistory,
} from './useThreadHistory';
import type { AgentState } from './useAgent';

/** The partition an agent's entry points use when they don't set a `partition_key`. */
const DEFAULT_PARTITION = 'default';

/** @beta */
export enum ThreadEvent {
  /** Emits once the transport establishes a thread id (A2A `contextId`). args: (threadId: string) */
  ThreadStarted = 'threadStarted',
}

/** @beta */
export type ThreadCallbacks = {
  [ThreadEvent.ThreadStarted]: (threadId: string) => void;
};

/** A credential fetch: `tokenSource.fetch(...)` bound to the thread's fetch options. */
export type ThreadTokenSourceFetch = (force?: boolean) => Promise<TokenSourceResponseObject>;

/**
 * The minimal surface `useAgent` needs to derive agent state from an attached call: the call's
 * connection state and the agent-connect-timeout controls. The call's `Room` is NOT part of this —
 * the thread owns the single canonical `Room` (`internal.room`), which an attached call registers via
 * `registerCall`. A `useSessionCall` return and the composite `useSession` return both drive this; a
 * `useThread` exposes its active call (if any) on `internal.activeCall`, so `useAgent(thread)` can
 * resolve one.
 * @beta
 */
export type ActiveCall = {
  connectionState: ConnectionState;
  internal: {
    agentConnectTimeoutMilliseconds?: number;

    agentTimeoutFailureReason: string | null;
    startAgentTimeout: (agentConnectTimeoutMilliseconds?: number) => void;
    clearAgentTimeout: () => void;
    clearAgentTimeoutFailureReason: () => void;
    updateAgentTimeoutState: (agentState: AgentState) => void;
    updateAgentTimeoutParticipantExists: (agentParticipantExists: boolean) => void;
  };
};

/**
 * The agent's text-mode response lifecycle, shared across the thread's consumers. The `task-*` values are
 * the raw A2A task states (kebab-cased, matching the `TASK_STATE_*` enum), so they reflect what the agent
 * is actually doing — and the `task-` prefix namespaces them apart from the voice states in `AgentState`:
 *   - `idle`: at rest. During a send the POST is in flight (`useThreadMessages().isSending`), still `idle`.
 *   - `task-submitted` / `task-working`: the agent has accepted the turn / is working on it (A2A
 *     `SUBMITTED` / `WORKING`). A2A `COMPLETED` and `CANCELED` settle back to `idle`. (A simple
 *     answer-immediately agent typically goes `task-submitted` → `idle` without ever reporting `WORKING`.)
 *   - `task-input-required`: the turn paused awaiting more user input (the stream closed). Sending the
 *     next message resumes it.
 * Driven by `useThreadMessages().send()`; read by `useAgent` when no call is connected.
 *
 * A2A also has an `auth-required` task state; it is intentionally NOT surfaced here. Authorization is
 * handled out-of-band, so `useThreadMessages().send()` only logs a warning when it sees one and leaves
 * the turn's state unchanged.
 *
 * A failed turn (A2A `FAILED`, or a transport error) is surfaced separately via
 * `internal.textAgentFailureReason` (folded into `useAgent().failureReasons`), not as a value here, so it
 * can carry a reason and be cleared on the next send. Unlike a voice failure, a text failure is NOT
 * terminal: the next send clears it.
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
 * History loading is reported separately, by `useThreadMessages().status`. (A future `creating` state
 * may cover a thread being created.)
 * @beta
 */
export type ThreadStatus = 'loading' | 'ready' | 'error';

type ThreadStateCommon = {
  /** The active conversation/thread id (A2A `contextId`), or null before one is established. */
  threadId: string | null;

  /** The text transport this thread sends and receives chat over. */
  textTransport: TextTransport;

  internal: {
    /** Fires `ThreadEvent.ThreadStarted` when the transport first establishes a thread id. */
    emitter: TypedEventEmitter<ThreadCallbacks>;
    tokenSource: TokenSourceConfigurable | TokenSourceFixed;
    /** The shared credential fetch, reused by an attached call for its room token. */
    tokenSourceFetch: ThreadTokenSourceFetch;
    /** The shared, mode-independent message store. */
    messageStore: ThreadMessageStore;
    /**
     * The single canonical `Room` for this thread. When a call is attached it is that call's room
     * (registered via `registerCall`); otherwise it is a disconnected placeholder, so `useAgent` can
     * run its room-derived hooks even for a call-less, text-only thread.
     */
    room: Room;
    /** The call currently attached to this thread (registered by `useSessionCall`), or null. */
    activeCall: ActiveCall | null;
    /**
     * Register (or clear, with null) the call attached to this thread, together with its room (which
     * becomes `internal.room` while attached). Used by `useSessionCall`.
     */
    registerCall: (call: ActiveCall | null, room?: Room | null) => void;
    /**
     * Register a history consumer (a mounted `useThreadMessages`). The first registration opts the
     * thread into its lazy latest-page load; `useThread` alone never fetches. Returns an unsubscribe
     * (currently a no-op — the opt-in latch is monotonic). Used by `useThreadMessages`.
     */
    registerHistorySubscriber: () => () => void;
    /** The shared text-mode response lifecycle, driven by `useThreadMessages().send()`. */
    textAgentState: ThreadTextAgentState;
    /** Set the shared text-mode response lifecycle. Used by `useThreadMessages().send()`. */
    setTextAgentState: (state: ThreadTextAgentState) => void;
    /**
     * What the agent last said it's doing on the current text turn (a `working` status update, such
     * as "Checking the calendar."), or null. Cleared once the answer starts and when the turn ends.
     * Read by `useAgent().taskStatus`.
     */
    textAgentTaskStatus: string | null;
    /** Set (or clear, with null) the text turn's task status. Used by `useThreadMessages().send()`. */
    setTextAgentTaskStatus: (status: string | null) => void;
    /**
     * The reason the last text turn failed, or null. Driven by `useThreadMessages().send()` and folded
     * into `useAgent().failureReasons` (so a text failure surfaces as `state: 'failed'`). Cleared at
     * the start of the next send, so text failures are not terminal.
     */
    textAgentFailureReason: string | null;
    /** Set (or clear, with null) the last text-turn failure reason. Used by `useThreadMessages().send()`. */
    setTextAgentFailureReason: (reason: string | null) => void;
    /**
     * The thread's history paging, shared by every `useThreadMessages` so they don't fight. Nothing is
     * fetched until a `useThreadMessages` mounts.
     */
    history: ThreadHistory;
    /**
     * The current thread-action abort signal. `useThreadMessages().send()` ties every send to it, so
     * switching threads cancels the old thread's in-flight send. Read it at call time (it is replaced on
     * navigation). Used by `useThreadMessages`.
     */
    getThreadActionSignal: () => AbortSignal;
  };
};

/** @beta */
export type UseThreadReturn =
  | ({ status: 'loading' } & ThreadStateCommon)
  | ({ status: 'ready' } & ThreadStateCommon)
  | ({ status: 'error'; error: Error | null } & ThreadStateCommon);

/** @internal */
export function isUseThreadReturn(value: unknown): value is UseThreadReturn {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    'textTransport' in value &&
    'internal' in value &&
    !('room' in value)
  );
}

type UseThreadCommonOptions = {
  /**
   * The name of the agent's text endpoint (`a2a_session(endpoint=...)`), such as `chat`. Text
   * messages sent via useThreadMessages go to it, not the data channel. It is found under the agent
   * and deployment the thread's token names: its agent dispatch (`agentName`, `deployment`) or its
   * `agentEndpoint` grant. Required to send text; a voice-only thread can leave it out.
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
     * Overrides the Public API base URL that history is read from, which is otherwise derived from the
     * credentials' server url (e.g. to point at a local mock).
     */
    publicApiUrl?: string;
    /**
     * The partition of the thread that history is read from: the `partition_key` of the agent's text
     * endpoint. Defaults to `'default'`, the agent's own default; `null` reads every partition.
     *
     * Every agent that takes part in a thread writes its own partition. An agent that delegates to
     * another endpoint of the project shares the thread with it, and that endpoint's partition holds
     * the delegating agent's requests as user messages. Reading one partition keeps them from showing
     * as the user's. Messages read from history say which partition they're in (`partition`).
     *
     * Set it to the text endpoint's `partition_key` when the agent sets one: otherwise the
     * conversation's own messages are left out of history.
     */
    partition?: string | null;
  };

  /**
   * TEMPORARY: route the thread's browser requests (the A2A text endpoint and the Public API history)
   * through a cors-anywhere-style CORS proxy, so they work from a browser before those endpoints send
   * CORS headers themselves. Each request url becomes `${corsProxy}/<original url>` (e.g.
   * `https://cors-anywhere.herokuapp.com/https://beta-api.livekit.cloud/...`). It does not affect voice
   * (livekit-client's own requests) or the token fetch. Remove this option once CORS lands server-side.
   */
  corsProxy?: string;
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
 * pass), so there is no `threadId` option here. `useThread` decodes the token to resolve the thread and
 * throws if the token has none — creating a new thread with a fixed source is the caller's job.
 * @beta
 */
export type UseThreadFixedOptions = UseThreadCommonOptions;

/** Internal hook that builds a function which properly invokes `tokenSource.fetch(...)` with any
 * fetch options, memoizing the options so the returned callback stays stable across renders. */
function useThreadTokenSourceFetch(
  tokenSource: TokenSourceConfigurable | TokenSourceFixed,
  unstableRestOptions: TokenSourceFetchOptions,
): ThreadTokenSourceFetch {
  const isConfigurable = tokenSource instanceof TokenSourceConfigurable;

  const memoizedTokenFetchOptionsRef = React.useRef<TokenSourceFetchOptions | null>(
    isConfigurable ? unstableRestOptions : null,
  );

  React.useEffect(() => {
    if (!isConfigurable) {
      memoizedTokenFetchOptionsRef.current = null;
      return;
    }

    if (
      memoizedTokenFetchOptionsRef.current !== null &&
      areTokenSourceFetchOptionsEqual(memoizedTokenFetchOptionsRef.current, unstableRestOptions)
    ) {
      return;
    }
    memoizedTokenFetchOptionsRef.current = unstableRestOptions;
  }, [isConfigurable, unstableRestOptions]);

  return React.useCallback(
    async (force?: boolean) => {
      if (isConfigurable) {
        if (!memoizedTokenFetchOptionsRef.current) {
          throw new Error(
            `useThread - memoized token fetch options are not set, but the passed tokenSource was an instance of TokenSourceConfigurable. If you are seeing this please make a new GitHub issue!`,
          );
        }
        return tokenSource.fetch(memoizedTokenFetchOptionsRef.current, force);
      } else {
        return tokenSource.fetch();
      }
    },
    [isConfigurable, tokenSource],
  );
}

/**
 * A Thread is a durable conversation with an agent (one A2A `contextId` / `AT_…` thread). It owns the
 * text transport, the shared message store, the thread id, and the thread's history; a voice `useSession`
 * attaches to it for a live room. `useSession` composes a thread and a call together.
 * @beta
 */
export function useThread(
  tokenSource: TokenSourceConfigurable,
  options?: UseThreadConfigurableOptions,
): UseThreadReturn;
/**
 * A Thread is a durable conversation with an agent (one A2A `contextId` / `AT_…` thread). It owns the
 * text transport, the shared message store, the thread id, and the thread's history; a voice `useSession`
 * attaches to it for a live room. `useSession` composes a thread and a call together.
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
  const { textEndpoint, history: historyOptions, corsProxy } = options;
  const historyPartition =
    historyOptions?.partition === undefined ? DEFAULT_PARTITION : historyOptions.partition;
  const historyPageSize = historyOptions?.pageSize ?? DEFAULT_THREAD_HISTORY_PAGE_SIZE;
  const publicApiUrl = historyOptions?.publicApiUrl;

  // The thread id is null until it is established: resolved by decoding the issued token on mount (see
  // the decode effect below), or — for a configurable source that created a new thread — assigned by
  // the transport on the first message. The public surface exposes `string | null`.
  const [threadId, setThreadId] = React.useState<string | null>(null);

  // The shared, mode-independent message store.
  const messageStore = useThreadMessageStore();

  // A per-thread "action" abort controller. Every send ties its signal to this one (see
  // `useThreadMessages`), so switching threads can cancel the old thread's in-flight send by aborting
  // it. The reset effect below replaces it on navigation. Read through a getter so a send always binds
  // to the current controller.
  const threadActionControllerRef = React.useRef(new AbortController());
  const getThreadActionSignal = React.useCallback(
    () => threadActionControllerRef.current.signal,
    [],
  );

  const emitter = React.useMemo(() => new EventEmitter() as TypedEventEmitter<ThreadCallbacks>, []);

  // The single canonical room for this thread. Until a call attaches, it is a disconnected
  // placeholder so `useAgent` (which runs unconditional room-derived hooks) works for a text-only
  // thread; a never-connected room yields no remote participants and no tracks, exactly as text mode
  // wants. When a call attaches, `registerCall` swaps in the call's room.
  const placeholderRoom = React.useMemo(() => new Room(), []);
  React.useEffect(() => {
    return () => {
      placeholderRoom.disconnect();
    };
  }, [placeholderRoom]);

  // The call attached to this thread, registered by `useSessionCall`, so `useAgent(thread)` can resolve it.
  // A thread with no active call drives no voice agent state (that is a call/room concern).
  const [activeCall, setActiveCall] = React.useState<ActiveCall | null>(null);
  const [callRoom, setCallRoom] = React.useState<Room | null>(null);
  const registerCall = React.useCallback((call: ActiveCall | null, room?: Room | null) => {
    setActiveCall(call);
    setCallRoom(room ?? null);
  }, []);
  const room = callRoom ?? placeholderRoom;

  // The shared text-mode response lifecycle (idle → thinking → typing → idle), driven by
  // `useThreadMessages().send()` and read by `useAgent` when no call is connected.
  const [textAgentState, setTextAgentState] = React.useState<ThreadTextAgentState>('idle');
  // The last text-turn failure reason (folded into useAgent().failureReasons), cleared on next send.
  const [textAgentFailureReason, setTextAgentFailureReason] = React.useState<string | null>(null);
  const [textAgentTaskStatus, setTextAgentTaskStatus] = React.useState<string | null>(null);

  // History is lazy: it loads only once a `useThreadMessages` mounts and registers as a consumer. A
  // monotonic latch (set once, never reset) is all that gate needs, and it keeps the single load path
  // in useThreadHistory free of a "last consumer left" cancellation edge.
  const [hasHistoryConsumer, setHasHistoryConsumer] = React.useState(false);
  const registerHistorySubscriber = React.useCallback(() => {
    setHasHistoryConsumer(true);
    return () => {};
  }, []);

  const {
    // `textEndpoint`/`history`/`corsProxy` are thread concerns; strip them so they never reach the token
    // fetch options (areTokenSourceFetchOptionsEqual throws on unknown keys). `threadId` is intentionally
    // left in: for a configurable source it is a valid `TokenSourceFetchOptions` key and flows to the
    // fetch so the minted token carries the thread.
    textEndpoint: _textEndpoint,
    history: _history,
    corsProxy: _corsProxy,
    ...unstableRestOptions
  } = options;

  // The thread id the caller explicitly asked to resume (a configurable source's `threadId` fetch
  // option), or undefined. It is authoritative: it wins over the established state below, so changing it
  // switches threads (and re-runs the decode effect). A fixed source has no such option (undefined).
  const requestedThreadId = (unstableRestOptions as TokenSourceFetchOptions).threadId;

  // When the caller stops requesting a thread (`threadId` goes from an id to undefined), they want a
  // fresh conversation: forget the established thread too. Otherwise `currentThreadId` below would
  // fall back to it, the token would be re-minted for the old thread, and the decode would resume it.
  // This adjusts state during render (React's "store info from previous renders" pattern), so the
  // token fetch options built below never carry the old thread. Only the defined -> undefined
  // transition resets: a thread the transport created on the first send (with no thread ever
  // requested) is kept.
  const [previousRequestedThreadId, setPreviousRequestedThreadId] =
    React.useState(requestedThreadId);
  if (previousRequestedThreadId !== requestedThreadId) {
    setPreviousRequestedThreadId(requestedThreadId);
    if (requestedThreadId === undefined) {
      setThreadId(null);
    }
  }

  // The thread this hook is on: the one the caller asked for, from the moment it asks, or else the one
  // established so far (decoded from the token, or created by the first send). The token, the text
  // transport, history and the public `threadId` all follow it, so they switch threads together, in
  // the same render. Waiting for the decode instead would leave a window, one token round trip long,
  // where a send goes out with the new thread's token but the old thread's id, and history still
  // shows the old thread.
  const currentThreadId = requestedThreadId ?? threadId;

  // Carry the thread id as the agent dispatch's dedicated `thread_id` (`RoomAgentDispatch.thread_id`),
  // so an attached call's agent is dispatched against this thread. The agents-2.0 worker resolves the
  // call's thread from `Job.thread_id` (populated by the dispatcher from this field), not from the
  // free-form dispatch metadata. The room token is fetched through this same credential.
  //
  // Omitted for a brand-new thread.
  const tokenFetchOptions: TokenSourceFetchOptions = currentThreadId
    ? { ...unstableRestOptions, threadId: currentThreadId }
    : unstableRestOptions;
  const tokenSourceFetch = useThreadTokenSourceFetch(tokenSource, tokenFetchOptions);

  const textTransport = React.useMemo(
    () =>
      new TextTransport({
        endpoint: textEndpoint,
        getCredentials: tokenSourceFetch,
        threadId: currentThreadId ?? undefined,
        publicApiUrl,
        corsProxy,
      }),
    [textEndpoint, tokenSourceFetch, currentThreadId, publicApiUrl, corsProxy],
  );

  // History paging, shared by every useThreadMessages. It also owns the transcript's lifecycle across
  // thread switches (a switch drops the previous thread's messages).
  const history = useThreadHistory({
    threadId: currentThreadId,
    textTransport,
    messageStore,
    pageSize: historyPageSize,
    // A thread's items are keyed by partition (the endpoint's `partition_key`), not by the dispatch
    // `agentName`: the frontdesk example's `dentist` agent writes partition `frontend`.
    partition: historyPartition,
    enabled: hasHistoryConsumer,
  });
  const { onThreadStarted } = history;

  useEvents(
    textTransport,
    'threadStarted',
    (newThreadId: string) => {
      // The first send created this thread, so there is no older history to fetch.
      onThreadStarted(newThreadId);
      setThreadId(newThreadId);
      emitter.emit(ThreadEvent.ThreadStarted, newThreadId);
    },
    [onThreadStarted],
  );

  const [status, setStatus] = React.useState<ThreadStatus>('loading');
  // The credential/thread error behind `status: 'error'` (e.g. the token source refused the thread, or
  // a fixed token carries no thread). Surfaced on the return rather than thrown, so a refused thread
  // doesn't blank the page — the app can show a recoverable message, like other `status: 'error'` hooks.
  const [tokenError, setTokenError] = React.useState<Error | null>(null);

  // Read the latest credential fetch without depending on it: the fetch identity changes as the thread
  // id is injected into its options, and the decode must run once per token source, not loop on its
  // own output.
  const tokenSourceFetchRef = React.useRef(tokenSourceFetch);
  tokenSourceFetchRef.current = tokenSourceFetch;

  // The token is the single source of truth for which thread this is. Eagerly fetch it on mount, decode
  // it, and take the thread id from the agent dispatch inside it. This also pre-caches the credential, so
  // the first send / attached call doesn't wait on a token round-trip.
  React.useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    // Clear any prior error so a re-decode (new token source / requested thread) can recover.
    setTokenError(null);
    void (async () => {
      try {
        const { participantToken } = await tokenSourceFetchRef.current();
        if (cancelled) {
          return;
        }
        const payload = decodeTokenPayload(participantToken);
        const decodedThreadId = payload.roomConfig?.agents?.find((agent) =>
          Boolean(agent.threadId),
        )?.threadId;
        if (decodedThreadId) {
          // Resume the thread the token names. (A `null` decode is left as-is: a configurable source
          // creates a new thread on the first message, surfaced later via `threadStarted`.)
          setThreadId(decodedThreadId);
        } else if (!(tokenSource instanceof TokenSourceConfigurable)) {
          // A fixed token source with no thread baked in can't resolve a thread, and — unlike a
          // configurable source — can't create one. Surface it as `status: 'error'` (via the catch)
          // rather than silently misbehaving.
          throw new Error(
            'useThread: the fixed token source issued a token with no thread id. Bake a thread id into ' +
              'the token (RoomAgentDispatch.thread_id), or use a configurable token source to create one.',
          );
        }
        setStatus('ready');
      } catch (err) {
        if (!cancelled) {
          setTokenError(err instanceof Error ? err : new Error(String(err)));
          setStatus('error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Re-decode when the token source changes, or when the caller asks to resume a different thread
    // (`requestedThreadId`). `threadStarted` sets the thread id directly, so it is not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenSource, requestedThreadId]);

  // Cancel the old thread's pending actions when the user navigates to a different thread, so they do
  // not leak into the new one: abort the action controller (canceling any in-flight send) and clear the
  // queued sends. Keyed on the token inputs ([tokenSource, requestedThreadId]) — the same navigation
  // signal as the decode effect — and NOT on `threadId` state, so creating a thread on the first send
  // (`threadStarted` sets `threadId` without changing these inputs) does not cancel the create flow.
  // Skips the initial mount (nothing to cancel yet).
  //
  // Asking for the thread that is already open is not navigation either: an app that shows a new
  // conversation's thread (e.g. in its thread list) asks for it as soon as `ThreadStarted` fires, while
  // the send that started it is still streaming the reply.
  const didMountThreadRef = React.useRef(false);
  React.useEffect(() => {
    if (!didMountThreadRef.current) {
      didMountThreadRef.current = true;
      return;
    }
    if (requestedThreadId !== undefined && requestedThreadId === threadId) {
      return;
    }
    threadActionControllerRef.current.abort(new Error('The thread was switched.'));
    threadActionControllerRef.current = new AbortController();
    messageStore.clearQueuedSends(
      new ThreadMessageSendError('thread-switched', 'The thread was switched.'),
    );
    // Only the token inputs are navigation; `messageStore.clearQueuedSends` is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenSource, requestedThreadId]);

  const internal = React.useMemo(
    () => ({
      emitter,
      tokenSource,
      tokenSourceFetch,
      messageStore,
      room,
      activeCall,
      registerCall,
      registerHistorySubscriber,
      textAgentState,
      setTextAgentState,
      textAgentTaskStatus,
      setTextAgentTaskStatus,
      textAgentFailureReason,
      setTextAgentFailureReason,
      history,
      getThreadActionSignal,
    }),
    [
      emitter,
      tokenSource,
      tokenSourceFetch,
      messageStore,
      room,
      activeCall,
      registerCall,
      registerHistorySubscriber,
      textAgentState,
      setTextAgentState,
      textAgentTaskStatus,
      setTextAgentTaskStatus,
      textAgentFailureReason,
      setTextAgentFailureReason,
      history,
      getThreadActionSignal,
    ],
  );

  const result = React.useMemo((): UseThreadReturn => {
    const common: ThreadStateCommon = {
      threadId: currentThreadId,
      textTransport,
      internal,
    };

    switch (status) {
      case 'loading':
        return { ...common, status: 'loading' };
      case 'ready':
        return { ...common, status: 'ready' };
      case 'error':
        return { ...common, status: 'error', error: tokenError };
    }
  }, [status, currentThreadId, textTransport, internal, tokenError]);

  return result;
}

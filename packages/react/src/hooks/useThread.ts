import * as React from 'react';
import type TypedEventEmitter from 'typed-emitter';
import {
  ConnectionState,
  Room,
  TokenSourceConfigurable,
  TokenSourceFixed,
  TokenSourceFetchOptions,
  type TokenSourceResponseObject,
} from 'livekit-client';
import { EventEmitter } from 'events';

import { TextTransport, type TextTransportBaseUrl } from '../text-transport/TextTransport';
import { useThreadMessageStore, type ThreadMessageStore } from './useThreadMessageStore';
import { useEvents } from './useEvents';
import {
  useThreadHistory,
  DEFAULT_THREAD_HISTORY_PAGE_SIZE,
  type ThreadHistory,
} from './useThreadHistory';
import type { AgentState } from './useAgent';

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
 * The agent's text-mode response lifecycle, shared across the thread's consumers:
 *   - `idle`: at rest (nothing in flight).
 *   - `thinking`: a sent message has reached the server and we are awaiting the response.
 *   - `typing`: the response is streaming back (the text-mode equivalent of voice `speaking`).
 *   - `input-required`: the turn paused awaiting more user input (the stream closed). Sending the next
 *     message resumes it.
 * Driven by `useThreadMessages().send()`; read by `useAgent` when no call is connected.
 *
 * A failed turn is surfaced separately via `internal.textAgentFailureReason` (folded into
 * `useAgent().failureReasons`), not as a value here, so it can carry a reason and be cleared on the
 * next send. Unlike a voice failure, a text failure is NOT terminal: the next send clears it.
 * @beta
 */
export type ThreadTextAgentState = 'idle' | 'thinking' | 'typing' | 'input-required';

/**
 * The thread's readiness lifecycle. A thread has no persistent socket (text is request/response per
 * turn), so this is not a connection state:
 *   - `idle`: initial, before the first readiness pass.
 *   - `ready`: ready to send and receive.
 * History loading is reported separately, by `useThreadMessages().status`.
 * @beta
 */
export type ThreadStatus = 'idle' | 'ready';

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
  };
};

/** @beta */
export type UseThreadReturn =
  ({ status: 'idle' } & ThreadStateCommon) | ({ status: 'ready' } & ThreadStateCommon);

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
   * The A2A interface base URL (or a callback building it from the project id) for the thread's text
   * transport. Text messages sent via useThreadMessages go here, not the data channel.
   */
  textBaseUrl?: TextTransportBaseUrl;

  /**
   * An existing conversation/thread id to resume. Seeds the text transport's thread id (its history is
   * loaded once a `useThreadMessages` mounts); omit to let the agent create a new thread on the first
   * message.
   */
  threadId?: string;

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
  };
};

/** @beta */
export type UseThreadConfigurableOptions = UseThreadCommonOptions & TokenSourceFetchOptions;
/** @beta */
export type UseThreadFixedOptions = UseThreadCommonOptions;

/**
 * Given two TokenSourceFetchOptions values, check to see if they are deep equal.
 *
 * FIXME: swap this for an import from livekit-client once
 * https://github.com/livekit/client-sdk-js/pull/1733 is merged and published!
 * */
function areTokenSourceFetchOptionsEqual(a: TokenSourceFetchOptions, b: TokenSourceFetchOptions) {
  const allKeysSet = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<
    keyof TokenSourceFetchOptions
  >;

  for (const key of allKeysSet) {
    switch (key) {
      case 'roomName':
      case 'participantName':
      case 'participantIdentity':
      case 'participantMetadata':
      case 'participantAttributes':
      case 'agentName':
      case 'agentMetadata':
      case 'deployment':
        if (a[key] !== b[key]) {
          return false;
        }
        break;
      default:
        // ref: https://stackoverflow.com/a/58009992
        const exhaustiveCheckedKey: never = key;
        throw new Error(`Options key ${exhaustiveCheckedKey} not being checked for equality!`);
    }
  }

  return true;
}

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
 * Encode the thread id into an agent-dispatch metadata string. The agents-2.0 worker reads the thread
 * from `thread_id` of the JSON-decoded dispatch metadata (livekit-agents worker.py), so we merge
 * `thread_id` into any existing metadata JSON. An attached call's room token is fetched through this
 * same credential, so the dispatched agent joins this thread.
 */
function withThreadIdMetadata(agentMetadata: string | undefined, threadId: string): string {
  let base: Record<string, unknown> = {};
  if (agentMetadata) {
    try {
      const parsed = JSON.parse(agentMetadata);
      if (parsed && typeof parsed === 'object') {
        base = parsed as Record<string, unknown>;
      }
    } catch {
      // Non-JSON metadata can't carry a thread_id key; it is replaced.
    }
  }
  return JSON.stringify({ ...base, thread_id: threadId });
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
  const { textBaseUrl, threadId: userProvidedThreadId, history: historyOptions } = options;
  const historyPageSize = historyOptions?.pageSize ?? DEFAULT_THREAD_HISTORY_PAGE_SIZE;
  const publicApiUrl = historyOptions?.publicApiUrl;

  // The thread id is null until one is established (either provided here or assigned by the transport
  // on the first message). The public surface exposes `string | null`.
  const [threadId, setThreadId] = React.useState<string | null>(userProvidedThreadId ?? null);
  React.useEffect(() => setThreadId(userProvidedThreadId ?? null), [userProvidedThreadId]);

  // The shared, mode-independent message store.
  const messageStore = useThreadMessageStore();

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

  // History is lazy: it loads only once a `useThreadMessages` mounts and registers as a consumer. A
  // monotonic latch (set once, never reset) is all that gate needs, and it keeps the single load path
  // in useThreadHistory free of a "last consumer left" cancellation edge.
  const [hasHistoryConsumer, setHasHistoryConsumer] = React.useState(false);
  const registerHistorySubscriber = React.useCallback(() => {
    setHasHistoryConsumer(true);
    return () => {};
  }, []);

  const {
    // `textBaseUrl`/`threadId`/`history` are thread concerns; strip them so they never reach the token
    // fetch options (areTokenSourceFetchOptionsEqual throws on unknown keys).
    textBaseUrl: _textBaseUrl,
    threadId: _threadId,
    history: _history,
    ...unstableRestOptions
  } = options;

  // Carry the thread id in the agent dispatch metadata so an attached call's agent is dispatched
  // against this thread (the room token is fetched through the same credential).
  const tokenFetchOptions =
    threadId === null
      ? unstableRestOptions
      : {
          ...unstableRestOptions,
          agentMetadata: withThreadIdMetadata(
            (unstableRestOptions as TokenSourceFetchOptions).agentMetadata,
            threadId,
          ),
        };
  const tokenSourceFetch = useThreadTokenSourceFetch(tokenSource, tokenFetchOptions);

  const textTransport = React.useMemo(
    () =>
      new TextTransport({
        baseUrl: textBaseUrl,
        getCredentials: tokenSourceFetch,
        threadId: threadId ?? undefined,
        publicApiUrl,
      }),
    [textBaseUrl, tokenSourceFetch, threadId, publicApiUrl],
  );

  // History paging, shared by every useThreadMessages. It also owns the transcript's lifecycle across
  // thread switches (a switch drops the previous thread's messages).
  const history = useThreadHistory({
    threadId,
    textTransport,
    messageStore,
    pageSize: historyPageSize,
    // Fetch every lane's items (no agent filter). A thread's items are keyed by the agent's *lane*
    // (the a2a_session `partition_key`), not the dispatch `agentName` — e.g. the frontdesk example
    // stores under lane `frontend` while agentName is `dentist`, so filtering by agentName returned
    // nothing. Per-lane selection is a future concern (see the multi-agent note on useThreadMessages).
    agent: undefined,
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

  const [status, setStatus] = React.useState<ThreadStatus>('idle');
  React.useEffect(() => {
    setStatus('ready');
  }, []);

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
      textAgentFailureReason,
      setTextAgentFailureReason,
      history,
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
      textAgentFailureReason,
      setTextAgentFailureReason,
      history,
    ],
  );

  return React.useMemo((): UseThreadReturn => {
    const common: ThreadStateCommon = {
      threadId,
      textTransport,
      internal,
    };

    switch (status) {
      case 'idle':
        return { ...common, status: 'idle' };
      case 'ready':
        return { ...common, status: 'ready' };
    }
  }, [status, threadId, textTransport, internal]);
}

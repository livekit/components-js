import type TypedEventEmitter from 'typed-emitter';
import type {
  TokenSourceConfigurable,
  TokenSourceFixed,
  TokenSourceFetchOptions,
} from 'livekit-client';

import type { A2ATransport } from '../a2a-transport/A2ATransport';

/** @beta */
export enum ThreadEvent {
  /** Emits once the transport establishes a thread id (A2A `contextId`). args: (threadId: string) */
  ThreadStarted = 'threadStarted',
}

/** @beta */
export type ThreadCallbacks = {
  [ThreadEvent.ThreadStarted]: (threadId: string) => void;
};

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
export type ThreadStatus = 'loading' | 'ready' | 'error';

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
     * Resolve the thread's A2A text transport: the current instance, or — while one is being (re)built
     * from freshly fetched credentials — the next one. The transport is built asynchronously (its server
     * url comes from a token fetch), so a consumer that needs it awaits this rather than reading
     * `a2aTransport`, which is null during that window.
     */
    getTransport: () => Promise<A2ATransport>;
  };
};

/**
 * The A2A text transport this thread sends and receives chat over. It is built asynchronously from
 * freshly fetched credentials, so it is null while a build is in flight (the first load, or a rebuild
 * after the credentials change) and non-null once `status` is `ready`. Await `internal.getTransport` to
 * get it without racing the build.
 * @beta
 */
export type UseThreadReturn =
  | ({ status: 'loading'; a2aTransport: A2ATransport | null } & ThreadStateCommon)
  | ({ status: 'ready'; a2aTransport: A2ATransport } & ThreadStateCommon)
  | ({
      status: 'error';
      a2aTransport: A2ATransport | null;
      error: Error | null;
    } & ThreadStateCommon);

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

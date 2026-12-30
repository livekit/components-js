import * as React from 'react';
import { Future, log } from '@livekit/components-core';
import { decodeTokenPayload } from 'livekit-client';

import { A2ATransport, A2ATransportError } from '../a2a-transport/A2ATransport';
import type { ThreadTokenSourceFetch } from './useThreadTokenSourceFetch';

type UseA2ATransportOptions = {
  /** The agent's text endpoint (`a2a_session(endpoint=...)`). */
  endpoint?: string;
  /**
   * The thread the caller explicitly asked for, if any. It wins over the thread named in the token;
   * changing it rebuilds the transport.
   */
  threadId?: string;
};

/** A build is in flight: the first load, or a rebuild after the credentials or thread changed. */
type A2ATransportBuildLoading = {
  status: 'loading';
  a2aTransport: null;
  tokenThreadId?: undefined;
  error?: undefined;
};
/** The latest build succeeded. */
type A2ATransportBuildReady = {
  status: 'ready';
  a2aTransport: A2ATransport;
  /** The thread id the token this transport was built from names, or null if it names none. */
  tokenThreadId: string | null;
  error?: undefined;
};
/** The latest build failed: the credentials couldn't be fetched or decoded (`CredentialsFailed`). */
type A2ATransportBuildError = {
  status: 'error';
  a2aTransport: null;
  tokenThreadId?: undefined;
  error: A2ATransportError;
};

/**
 * Where the transport build is. Held as one state value, so the transport, the token's thread, and the
 * error always change together.
 * @internal
 */
export type A2ATransportBuildState =
  A2ATransportBuildLoading | A2ATransportBuildReady | A2ATransportBuildError;

/** @internal */
export type UseA2ATransportReturn = A2ATransportBuildState & {
  /** Resolves with the current transport, or waits for the next build. */
  getTransport: () => Promise<A2ATransport>;
};

const LOADING: A2ATransportBuildState = { status: 'loading', a2aTransport: null };

/**
 * Own an `A2ATransport` built from a thread's token source. The transport needs a server url, which only
 * exists after an async token fetch, so it can't be a `useMemo`: an effect (keyed on `tokenSourceFetch`
 * and the transport's own options) fetches the credentials, builds a fresh transport from the resolved
 * server url + a token function, and stores it in state.
 *
 * The transport's thread is fixed when it is built: the requested `threadId` if there is one, else the
 * thread named in the token (a resumed thread), else — when a rebuild is for the same conversation (the
 * same token fetch and requested thread; only the endpoint changed) — the thread the previous transport
 * established on its first send. A different thread means a new transport. The token's thread is also
 * returned (`tokenThreadId`), so `useThread` doesn't decode the token a second time.
 *
 * Returns the build's state (see {@link A2ATransportBuildState}) and `getTransport`, which resolves with
 * the transport the latest build produces. `useThread` builds its public, reactive handle on the state,
 * and exposes `getTransport` as its async accessor.
 *
 * Edge cases fail rather than being worked around: a `getTransport()` caller still waiting when its
 * build is canceled (the inputs changed, or the hook unmounted) is rejected with an `Aborted`
 * `A2ATransportError`.
 *
 * @internal
 */
export function useA2ATransport(
  tokenSourceFetch: ThreadTokenSourceFetch,
  { endpoint, threadId }: UseA2ATransportOptions,
): UseA2ATransportReturn {
  // The latest inputs, read by `build` (from the effect below, or from a `getTransport()` retry).
  const latestRef = React.useRef({ tokenSourceFetch, endpoint, threadId });
  latestRef.current = { tokenSourceFetch, endpoint, threadId };

  // The latest settled build, with the inputs it was built for. Null while a build is in flight.
  const [built, setBuilt] = React.useState<{
    tokenSourceFetch: ThreadTokenSourceFetch;
    endpoint: string | undefined;
    threadId: string | undefined;
    state: A2ATransportBuildState;
  } | null>(null);

  // The transport the current (or next) build produces, which `getTransport()` awaits. Null once a build
  // is canceled, until the next build (or caller) asks for a new one.
  const futureRef = React.useRef<Future<A2ATransport, A2ATransportError> | null>(null);
  const currentFuture = React.useCallback(() => {
    if (!futureRef.current) {
      futureRef.current = new Future<A2ATransport, A2ATransportError>();
      // A build can fail with no caller waiting on it yet. Pre-handle the rejection so it isn't reported
      // as unhandled; a caller that awaits `future.promise` still receives the error.
      futureRef.current.promise.catch(() => {});
    }
    return futureRef.current;
  }, []);
  // Futures whose build failed. Tracked here because a `Future` only reports that it settled, not how
  // (and only after a microtask).
  const failedFuturesRef = React.useRef(new WeakSet<Future<A2ATransport, A2ATransportError>>());

  // The latest-built transport. A rebuild (the credentials, endpoint, or requested thread changed)
  // deliberately does NOT disconnect the previous transport: `disconnect()` aborts its in-flight
  // requests, which would cancel the send that just created a thread the moment the app asks for that
  // thread (which rebuilds the transport). A genuine thread switch cancels the old send through the
  // thread-action signal instead.
  const transportRef = React.useRef<A2ATransport | null>(null);
  // Every transport this hook has built, so the unmount below disconnects all of them, not only the
  // latest: one replaced by a rebuild may still have a request in flight.
  const builtTransportsRef = React.useRef(new Set<A2ATransport>());
  // The token fetch and requested thread the latest transport was built for, so a rebuild can tell
  // whether the conversation changed (a new source, fetch option, or requested thread) or only the
  // endpoint did.
  const transportInputsRef = React.useRef<{
    tokenSourceFetch: ThreadTokenSourceFetch;
    threadId: string | undefined;
  } | null>(null);

  // Cancels the latest build.
  const cancelBuildRef = React.useRef<(() => void) | null>(null);

  // Build a transport for the latest inputs, settling the current future.
  const build = React.useCallback(() => {
    const { tokenSourceFetch, endpoint, threadId } = latestRef.current;
    const future = currentFuture();
    let canceled = false;
    cancelBuildRef.current = () => {
      canceled = true;
      // A caller still waiting on this build (the inputs changed, or the hook unmounted) gets an error
      // rather than waiting forever. Does nothing if the build already settled.
      future.reject?.(
        A2ATransportError.aborted('useA2ATransport: the transport build was canceled'),
      );
      // The next build (or caller) gets a fresh future.
      if (futureRef.current === future) {
        futureRef.current = null;
      }
    };
    void (async () => {
      let serverUrl: string;
      let decodedThreadId: string | null;
      try {
        const credentials = await tokenSourceFetch();
        serverUrl = credentials.serverUrl;
        // The thread id the token dispatches its agent with, if any.
        const agents = decodeTokenPayload(credentials.participantToken).roomConfig?.agents;
        decodedThreadId = agents?.find((agent) => Boolean(agent.threadId))?.threadId ?? null;
      } catch (err) {
        if (canceled) {
          log.debug('useA2ATransport: dropping the failure of a canceled transport build', err);
          return;
        }
        log.error('useA2ATransport: failed to build the transport', err);
        const error = A2ATransportError.credentialsFailed(err);
        setBuilt({
          tokenSourceFetch,
          endpoint,
          threadId,
          state: { status: 'error', a2aTransport: null, error },
        });
        failedFuturesRef.current.add(future);
        future.reject?.(error);
        return;
      }
      if (canceled) {
        log.debug('useA2ATransport: dropping a canceled transport build');
        return;
      }
      // A rebuild for the same conversation (the same token fetch and requested thread; only the
      // endpoint changed) stays on the thread the previous transport established. A new source, fetch
      // option, or requested thread is a new conversation, which does not inherit it.
      const previous = transportRef.current;
      const carriedThreadId =
        previous &&
        transportInputsRef.current?.tokenSourceFetch === tokenSourceFetch &&
        transportInputsRef.current.threadId === threadId
          ? previous.threadId
          : undefined;
      const created = new A2ATransport(
        serverUrl,
        async () => (await tokenSourceFetch()).participantToken,
        { endpoint, threadId: threadId ?? decodedThreadId ?? carriedThreadId },
      );
      transportRef.current = created;
      builtTransportsRef.current.add(created);
      transportInputsRef.current = { tokenSourceFetch, threadId };
      setBuilt({
        tokenSourceFetch,
        endpoint,
        threadId,
        state: { status: 'ready', a2aTransport: created, tokenThreadId: decodedThreadId },
      });
      future.resolve?.(created);
    })();
  }, [currentFuture]);

  // Build whenever the inputs change, canceling the previous build. A layout effect, so in the commit
  // where the inputs change the new build has started before any child's effects run: a child effect
  // calling `getTransport()` for the new thread waits for it, never resolving the previous transport.
  React.useLayoutEffect(() => {
    build();
    return () => cancelBuildRef.current?.();
  }, [tokenSourceFetch, endpoint, threadId, build]);

  // Resolve with the transport the latest build produces, waiting for it if needed. If that build
  // failed, build again first (e.g. the token service has recovered); callers that arrive during the
  // retry share it, and a build that succeeded is reused.
  const getTransport = React.useCallback((): Promise<A2ATransport> => {
    if (futureRef.current && failedFuturesRef.current.has(futureRef.current)) {
      futureRef.current = null;
      setBuilt(null);
      build();
    }
    return currentFuture().promise;
  }, [build, currentFuture]);

  // Disconnect every transport the hook built when it unmounts (aborting any in-flight request) — only
  // then, not on every rebuild; see `transportRef`.
  React.useEffect(() => {
    // The set is never replaced, so reading it here is the same as reading it at cleanup.
    const builtTransports = builtTransportsRef.current;
    return () => {
      for (const transport of builtTransports) {
        transport.disconnect().catch((err) => {
          log.warn('useA2ATransport: failed to disconnect the transport', err);
        });
      }
      builtTransports.clear();
    };
  }, []);

  // A build for other inputs is never exposed: until the latest inputs' build settles, it's `loading`.
  const isLatestBuild =
    built?.tokenSourceFetch === tokenSourceFetch &&
    built.endpoint === endpoint &&
    built.threadId === threadId;
  const state = isLatestBuild ? built.state : LOADING;
  return React.useMemo(() => ({ ...state, getTransport }), [state, getTransport]);
}

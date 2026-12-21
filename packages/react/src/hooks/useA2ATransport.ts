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
/** The latest build failed (e.g. the token fetch rejected). */
type A2ATransportBuildError = {
  status: 'error';
  a2aTransport: null;
  tokenThreadId?: undefined;
  error: Error;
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

/** The message a `getTransport()` caller gets when the hook unmounts before (or while) it waits. */
const UNMOUNTED_MESSAGE = 'useA2ATransport: the thread unmounted before its transport was built';

/**
 * Own an `A2ATransport` built from a thread's token source. The transport needs a server url, which only
 * exists after an async token fetch, so it can't be a `useMemo`: an effect (keyed on `tokenSourceFetch`
 * and the transport's own options) fetches the credentials, builds a fresh transport from the resolved
 * server url + a token function, and stores it in state.
 *
 * The transport's thread is fixed when it is built: the requested `threadId` if there is one, else the
 * thread named in the token (a resumed thread), else — when a rebuild is for the same conversation (the
 * same token fetch and requested thread; only the endpoint changed) — the thread the previous transport established on its
 * first send. A different thread means a new transport. The token's thread is also returned (`tokenThreadId`), so `useThread` doesn't decode the
 * token a second time.
 *
 * Returns the build's state (see {@link A2ATransportBuildState}) and `getTransport`, which resolves with
 * the transport built for the latest inputs, waiting for that build if needed. `useThread` builds its
 * public, reactive handle on the state, and exposes `getTransport` as its async accessor.
 *
 * Every build belongs to the inputs it was started for (its "build key"), and the latest key is known
 * during render. So in the render where the inputs change, the returned state is already `loading`
 * rather than the previous build, and a `getTransport()` called from a child effect in that same commit
 * (child effects run before this hook's own) waits for the new build instead of resolving the previous
 * one.
 *
 * @internal
 */
export function useA2ATransport(
  tokenSourceFetch: ThreadTokenSourceFetch,
  { endpoint, threadId }: UseA2ATransportOptions,
): UseA2ATransportReturn {
  // Identifies the inputs a build is for: a new key whenever they change. Recorded during render, so
  // the state and `getTransport()` know about new inputs before this hook's effect starts their build.
  const buildKey = React.useMemo(
    () => ({}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tokenSourceFetch, endpoint, threadId],
  );
  // The latest key and the inputs it is for, read by `build` (from the effect below, or from a
  // `getTransport()` retry).
  const latestRef = React.useRef({ key: buildKey, tokenSourceFetch, endpoint, threadId });
  latestRef.current = { key: buildKey, tokenSourceFetch, endpoint, threadId };

  // The latest settled build, with the key it was built for.
  const [built, setBuilt] = React.useState<{
    key: object;
    state: A2ATransportBuildState;
  } | null>(null);

  // One deferred transport per build key: `getTransport()` awaits the latest key's, and that key's
  // build settles it. Created on demand, so a caller can wait for a build that hasn't started yet.
  const futuresRef = React.useRef(new Map<object, Future<A2ATransport, Error>>());
  const futureFor = React.useCallback((key: object) => {
    let future = futuresRef.current.get(key);
    if (!future) {
      future = new Future<A2ATransport, Error>();
      // A build can fail with no caller waiting on it yet. Pre-handle the rejection so it isn't reported
      // as unhandled; a caller that awaits `future.promise` still receives the error.
      future.promise.catch(() => {});
      futuresRef.current.set(key, future);
    }
    return future;
  }, []);
  // Futures whose build failed. Tracked here because a `Future` only reports that it settled, not how
  // (and only after a microtask).
  const failedFuturesRef = React.useRef(new WeakSet<Future<A2ATransport, Error>>());
  // Whether the hook is unmounted (see the unmount effect below).
  const unmountedRef = React.useRef(false);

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

  // Each build gets a run number; starting another build (or unmounting) bumps it, which cancels the
  // one in flight: its result is discarded.
  const buildRunRef = React.useRef(0);

  // Build a transport for the latest inputs, settling their key's future.
  const build = React.useCallback(() => {
    const run = ++buildRunRef.current;
    const { key, tokenSourceFetch, endpoint, threadId } = latestRef.current;
    const future = futureFor(key);
    // Any other key's build that never settled (superseded, or from a render React discarded) won't
    // settle now; hand its waiters this build's outcome, so they wake up and `getTransport()` can check
    // whether it is still the latest. Settled ones are no longer needed.
    for (const [otherKey, other] of futuresRef.current) {
      if (otherKey === key) {
        continue;
      }
      if (!other.isResolved) {
        future.promise.then(other.resolve, other.reject);
      }
      futuresRef.current.delete(otherKey);
    }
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
        if (buildRunRef.current !== run) {
          log.debug('useA2ATransport: dropping the failure of a superseded transport build', {
            run,
            error: err,
          });
          return;
        }
        log.error('useA2ATransport: failed to build the transport', err);
        const error = err instanceof Error ? err : new Error(String(err));
        setBuilt({ key, state: { status: 'error', a2aTransport: null, error } });
        failedFuturesRef.current.add(future);
        future.reject?.(error);
        return;
      }
      if (buildRunRef.current !== run) {
        log.debug('useA2ATransport: dropping a superseded transport build', { run });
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
        key,
        state: { status: 'ready', a2aTransport: created, tokenThreadId: decodedThreadId },
      });
      future.resolve?.(created);
    })();
  }, [futureFor]);

  // Build whenever the inputs change. Cleanup cancels the build in flight.
  React.useEffect(() => {
    build();
    return () => {
      buildRunRef.current += 1;
    };
  }, [buildKey, build]);

  // Resolve with the transport built for the latest inputs. If the inputs change while waiting (or the
  // awaited build turns out to be for inputs that are no longer the latest), wait again for the latest
  // build, so a caller never receives a transport for a thread the app has moved away from. Each retry
  // waits on a build that hasn't settled yet, so this never spins.
  //
  // If the latest inputs' build failed, build again first (e.g. the token service has recovered); a
  // build that succeeded is reused. Callers that arrive during a retry share it.
  const getTransport = React.useCallback(async (): Promise<A2ATransport> => {
    for (;;) {
      if (unmountedRef.current) {
        throw A2ATransportError.aborted(UNMOUNTED_MESSAGE);
      }
      const key = latestRef.current.key;
      if (failedFuturesRef.current.has(futureFor(key))) {
        futuresRef.current.delete(key);
        setBuilt({ key, state: LOADING });
        build();
      }
      try {
        const transport = await futureFor(key).promise;
        if (latestRef.current.key === key) {
          return transport;
        }
      } catch (err) {
        if (latestRef.current.key === key) {
          throw err;
        }
      }
    }
  }, [futureFor, build]);

  // When the hook unmounts: disconnect every transport it built (aborting any in-flight request) — only
  // then, not on every rebuild; see `transportRef`. And settle every caller still waiting for a build,
  // since none will finish now. If the component comes back (StrictMode's effect replay tears down and
  // sets up again on mount), the build effect starts a new build.
  React.useEffect(() => {
    unmountedRef.current = false;
    // The map and set are never replaced, so reading them here is the same as reading them at cleanup.
    const futures = futuresRef.current;
    const builtTransports = builtTransportsRef.current;
    return () => {
      unmountedRef.current = true;
      for (const future of futures.values()) {
        if (!future.isResolved) {
          future.reject?.(A2ATransportError.aborted(UNMOUNTED_MESSAGE));
        }
      }
      futures.clear();
      for (const transport of builtTransports) {
        transport.disconnect().catch((err) => {
          log.warn('useA2ATransport: failed to disconnect the transport', err);
        });
      }
      builtTransports.clear();
    };
  }, []);

  // A build for older inputs is never exposed: until the latest inputs' build settles, it's `loading`.
  const state = built?.key === buildKey ? built.state : LOADING;
  return React.useMemo(() => ({ ...state, getTransport }), [state, getTransport]);
}

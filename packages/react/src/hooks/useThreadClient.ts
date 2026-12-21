import * as React from 'react';
import { Future, log } from '@livekit/components-core';

import { ThreadClient, ThreadClientError } from '../thread-client/ThreadClient';
import type { ThreadTokenSourceFetch } from './useThreadTokenSourceFetch';

type UseThreadClientOptions = {
  /** Overrides the Public API base URL, otherwise derived from the credentials' server url. */
  publicApiUrl?: string;
};

/** The message a `getClient()` caller gets when the hook unmounts before (or while) it waits. */
const UNMOUNTED_MESSAGE = 'useThreadClient: unmounted before the thread client was built';

/**
 * A deferred client for `getClient()` callers to await. A build can fail with no caller waiting on it
 * yet, so the rejection is pre-handled to keep it from being reported as unhandled; a caller that awaits
 * `promise` still receives the error.
 */
function createClientFuture() {
  const future = new Future<ThreadClient, Error>();
  future.promise.catch(() => {});
  return future;
}

/**
 * Own a `ThreadClient` built from a thread's token source. Like `useA2ATransport`, the client takes a
 * server url that only exists after an async fetch, so an effect (keyed on `tokenSourceFetch` and the
 * client's own options) resolves the credentials and builds the client from the server url + a token
 * function, storing it in state.
 *
 * Returns `getClient`, which resolves with the current client or waits for the next one. `useThreadList`
 * reads threads through it.
 *
 * @internal
 */
export function useThreadClient(
  tokenSourceFetch: ThreadTokenSourceFetch,
  { publicApiUrl }: UseThreadClientOptions,
): { getClient: () => Promise<ThreadClient> } {
  // The current (or next) client, as a deferred promise: `getClient()` awaits it, the build below settles
  // it. A caller that awaits across a rebuild stays attached to the same unsettled future, so the next
  // build resolves it rather than leaving it hung.
  const futureRef = React.useRef(createClientFuture());
  // Whether `futureRef`'s build failed. Tracked here because a `Future` only reports that it settled,
  // not how (and only after a microtask).
  const failedRef = React.useRef(false);
  // Whether the hook is unmounted (see the unmount effect below).
  const unmountedRef = React.useRef(false);

  // The latest inputs, read by `build` (from the effect below, or from a `getClient()` retry).
  const latestRef = React.useRef({ tokenSourceFetch, publicApiUrl });
  latestRef.current = { tokenSourceFetch, publicApiUrl };

  // Each build gets a run number; starting another build (or unmounting) bumps it, which cancels the
  // one in flight: its result is discarded.
  const buildRunRef = React.useRef(0);

  const build = React.useCallback(() => {
    const run = ++buildRunRef.current;
    const { tokenSourceFetch, publicApiUrl } = latestRef.current;
    // A new build is starting. If the current future already settled (a previous build resolved, or
    // failed), arm a fresh one so `getClient()` waits for this build rather than reading with stale
    // credentials (or re-throwing a stale error).
    if (futureRef.current.isResolved || failedRef.current) {
      futureRef.current = createClientFuture();
      failedRef.current = false;
    }
    const future = futureRef.current;
    void (async () => {
      let serverUrl: string;
      try {
        serverUrl = (await tokenSourceFetch()).serverUrl;
      } catch (error) {
        if (buildRunRef.current !== run) {
          log.debug('useThreadClient: dropping the failure of a superseded thread client build', {
            run,
            error,
          });
          return;
        }
        log.error('useThreadClient: failed to build the thread client', error);
        failedRef.current = true;
        future.reject?.(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      if (buildRunRef.current !== run) {
        log.debug('useThreadClient: dropping a superseded thread client build', { run });
        return;
      }
      const client = new ThreadClient(
        serverUrl,
        async () => (await tokenSourceFetch()).participantToken,
        { baseUrl: publicApiUrl },
      );
      future.resolve?.(client);
    })();
  }, []);

  // Build whenever the inputs change. Cleanup cancels the build in flight.
  React.useEffect(() => {
    build();
    return () => {
      buildRunRef.current += 1;
    };
  }, [tokenSourceFetch, publicApiUrl, build]);

  // Resolve with the client. If the last build failed, build again first (e.g. the token service has
  // recovered); a build that succeeded is reused. Callers that arrive during a retry share it.
  const getClient = React.useCallback(() => {
    if (unmountedRef.current) {
      return Promise.reject(ThreadClientError.aborted(UNMOUNTED_MESSAGE));
    }
    if (failedRef.current) {
      build();
    }
    return futureRef.current.promise;
  }, [build]);

  // When the hook unmounts, settle a caller still waiting for a build, since it won't finish now. A fresh
  // future is armed in case the component comes back (StrictMode's effect replay tears down and sets up
  // again on mount), so the build effect's next build settles that one.
  React.useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      futureRef.current.reject?.(ThreadClientError.aborted(UNMOUNTED_MESSAGE));
      futureRef.current = createClientFuture();
      failedRef.current = false;
    };
  }, []);

  return { getClient };
}

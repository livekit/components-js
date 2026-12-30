import * as React from 'react';
import { Future, log } from '@livekit/components-core';

import { ThreadClient, ThreadClientError } from '../thread-client/ThreadClient';
import type { ThreadTokenSourceFetch } from './useThreadTokenSourceFetch';

type UseThreadClientOptions = {
  /** Overrides the Public API base URL, otherwise derived from the credentials' server url. */
  publicApiUrl?: string;
};

/**
 * Own a `ThreadClient` built from a thread's token source. Like `useA2ATransport`, the client takes a
 * server url that only exists after an async fetch, so an effect (keyed on `tokenSourceFetch` and the
 * client's own options) resolves the credentials and builds the client from the server url + a token
 * function.
 *
 * Returns `getClient`, which resolves with the client the latest build produces, waiting for it if
 * needed. `useThreadList` reads threads through it. A caller still waiting when its build is canceled
 * (the inputs changed, or the hook unmounted) is rejected with an `Aborted` `ThreadClientError`.
 *
 * @internal
 */
export function useThreadClient(
  tokenSourceFetch: ThreadTokenSourceFetch,
  { publicApiUrl }: UseThreadClientOptions,
): { getClient: () => Promise<ThreadClient> } {
  // The latest inputs, read by `build` (from the effect below, or from a `getClient()` retry).
  const latestRef = React.useRef({ tokenSourceFetch, publicApiUrl });
  latestRef.current = { tokenSourceFetch, publicApiUrl };

  // The client the current (or next) build produces, which `getClient()` awaits. Null once a build is
  // canceled, until the next build (or caller) asks for a new one.
  const futureRef = React.useRef<Future<ThreadClient, ThreadClientError> | null>(null);
  const currentFuture = React.useCallback(() => {
    if (!futureRef.current) {
      futureRef.current = new Future<ThreadClient, ThreadClientError>();
      // A build can fail with no caller waiting on it yet. Pre-handle the rejection so it isn't reported
      // as unhandled; a caller that awaits `future.promise` still receives the error.
      futureRef.current.promise.catch(() => {});
    }
    return futureRef.current;
  }, []);
  // Futures whose build failed. Tracked here because a `Future` only reports that it settled, not how
  // (and only after a microtask).
  const failedFuturesRef = React.useRef(new WeakSet<Future<ThreadClient, ThreadClientError>>());
  // Cancels the latest build.
  const cancelBuildRef = React.useRef<(() => void) | null>(null);

  // Build a client for the latest inputs, settling the current future.
  const build = React.useCallback(() => {
    const { tokenSourceFetch, publicApiUrl } = latestRef.current;
    const future = currentFuture();
    let canceled = false;
    cancelBuildRef.current = () => {
      canceled = true;
      // A caller still waiting on this build (the inputs changed, or the hook unmounted) gets an error
      // rather than waiting forever. Does nothing if the build already settled.
      future.reject?.(
        ThreadClientError.aborted('useThreadClient: the thread client build was canceled'),
      );
      // The next build (or caller) gets a fresh future.
      if (futureRef.current === future) {
        futureRef.current = null;
      }
    };
    void (async () => {
      let serverUrl: string;
      try {
        serverUrl = (await tokenSourceFetch()).serverUrl;
      } catch (error) {
        if (canceled) {
          log.debug(
            'useThreadClient: dropping the failure of a canceled thread client build',
            error,
          );
          return;
        }
        log.error('useThreadClient: failed to build the thread client', error);
        failedFuturesRef.current.add(future);
        future.reject?.(ThreadClientError.credentialsFailed(error));
        return;
      }
      if (canceled) {
        log.debug('useThreadClient: dropping a canceled thread client build');
        return;
      }
      const client = new ThreadClient(
        serverUrl,
        async () => (await tokenSourceFetch()).participantToken,
        { baseUrl: publicApiUrl },
      );
      future.resolve?.(client);
    })();
  }, [currentFuture]);

  // Build whenever the inputs change, canceling the previous build. A layout effect, so a child effect
  // calling `getClient()` in the commit where the inputs change waits for the new build, never resolving
  // the previous client.
  React.useLayoutEffect(() => {
    build();
    return () => cancelBuildRef.current?.();
  }, [tokenSourceFetch, publicApiUrl, build]);

  // Resolve with the client the latest build produces. If that build failed, build again first (e.g. the
  // token service has recovered); callers that arrive during the retry share it, and a build that
  // succeeded is reused.
  const getClient = React.useCallback((): Promise<ThreadClient> => {
    if (futureRef.current && failedFuturesRef.current.has(futureRef.current)) {
      futureRef.current = null;
      build();
    }
    return currentFuture().promise;
  }, [build, currentFuture]);

  return { getClient };
}

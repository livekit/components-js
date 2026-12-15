import * as React from 'react';
import { log } from '@livekit/components-core';

import { ThreadClient } from '../thread-client/ThreadClient';
import { Future } from '../future';
import type { ThreadTokenSourceFetch } from './useThreadTokenSourceFetch';

type UseThreadClientOptions = {
  /** Overrides the Public API base URL, otherwise derived from the credentials' server url. */
  publicApiUrl?: string;
  /** TEMPORARY: route the client's requests through a CORS proxy. Remove once CORS lands server-side. */
  corsProxy?: string;
};

/**
 * Own a `ThreadClient` built from a thread's token source. Like `useA2ATransport`, the client takes a
 * server url that only exists after an async fetch, so an effect (keyed on `tokenSourceFetch` and the
 * client's own options) resolves the credentials and builds the client from the server url + a token
 * function, storing it in state.
 *
 * Returns the current instance (null while a build is in flight) and `getClient`, which resolves with the
 * current client or waits for the next one. `useThreadList` reads threads through `getClient`.
 *
 * @internal
 */
export function useThreadClient(
  tokenSourceFetch: ThreadTokenSourceFetch,
  { publicApiUrl, corsProxy }: UseThreadClientOptions,
): { threadClient: ThreadClient | null; getClient: () => Promise<ThreadClient> } {
  const [threadClient, setThreadClient] = React.useState<ThreadClient | null>(null);
  // The current (or next) client, as a deferred promise: `getClient()` awaits it, the build below settles
  // it. A caller that awaits across a rebuild stays attached to the same unsettled future, so the next
  // build resolves it rather than leaving it hung.
  const futureRef = React.useRef(new Future<ThreadClient>());

  const getClient = React.useCallback(() => futureRef.current.promise, []);

  React.useEffect(() => {
    let cancelled = false;
    // A new build is starting. If the current future already settled (a previous build resolved, or
    // failed), arm a fresh one so `getClient()` waits for this build rather than reading with stale
    // credentials (or re-throwing a stale error).
    if (futureRef.current.isResolved) {
      futureRef.current = new Future<ThreadClient>();
    }
    setThreadClient(null);
    void (async () => {
      try {
        const { serverUrl } = await tokenSourceFetch();
        if (cancelled) {
          return;
        }
        const client = new ThreadClient(
          serverUrl,
          async () => (await tokenSourceFetch()).participantToken,
          { baseUrl: publicApiUrl, corsProxy },
        );
        setThreadClient(client);
        futureRef.current.resolve?.(client);
      } catch (error) {
        if (cancelled) {
          return;
        }
        log.error('useThreadClient: failed to build the thread client', error);
        futureRef.current.reject?.(error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tokenSourceFetch, publicApiUrl, corsProxy]);

  return { threadClient, getClient };
}

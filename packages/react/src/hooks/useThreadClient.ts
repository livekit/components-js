import * as React from 'react';

import { ThreadClient } from '../thread-client/ThreadClient';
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
  const clientRef = React.useRef<ThreadClient | null>(null);
  const waitersRef = React.useRef<
    Array<{ resolve: (client: ThreadClient) => void; reject: (error: unknown) => void }>
  >([]);

  const getClient = React.useCallback(
    (): Promise<ThreadClient> =>
      clientRef.current
        ? Promise.resolve(clientRef.current)
        : new Promise<ThreadClient>((resolve, reject) => {
            waitersRef.current.push({ resolve, reject });
          }),
    [],
  );

  React.useEffect(() => {
    let cancelled = false;
    // A new build is starting: forget the old client so `getClient()` waits for the new one rather than
    // reading with stale credentials.
    clientRef.current = null;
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
        clientRef.current = client;
        setThreadClient(client);
        for (const waiter of waitersRef.current.splice(0)) {
          waiter.resolve(client);
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        for (const waiter of waitersRef.current.splice(0)) {
          waiter.reject(error);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tokenSourceFetch, publicApiUrl, corsProxy]);

  return { threadClient, getClient };
}

import * as React from 'react';
import { log } from '@livekit/components-core';

import { A2ATransport } from '../a2a-transport/A2ATransport';
import { Future } from '../future';
import type { ThreadTokenSourceFetch } from './useThreadTokenSourceFetch';

type UseA2ATransportOptions = {
  /** The agent's text endpoint (`a2a_session(endpoint=...)`). */
  endpoint?: string;
  /** Seed conversation id (A2A `contextId`) to resume. */
  threadId?: string;
  /** TEMPORARY: route the transport's requests through a CORS proxy. Remove once CORS lands server-side. */
  corsProxy?: string;
};

/**
 * Own an `A2ATransport` built from a thread's token source. The transport needs a server url, which only
 * exists after an async token fetch, so it can't be a `useMemo`: an effect (keyed on `tokenSourceFetch`
 * and the transport's own options) fetches the credentials, builds a fresh transport from the resolved
 * server url + a token function, and stores it in state. The previous transport is disconnected.
 *
 * Returns the current instance (null while a build is in flight — e.g. the first load, or a rebuild after
 * the credentials change) and `getTransport`, which resolves with the current transport or, if none is
 * built yet, waits for the next one. Both `useThread` (its public, reactive handle) and future consumers
 * (its async accessor) build on this.
 *
 * @internal
 */
export function useA2ATransport(
  tokenSourceFetch: ThreadTokenSourceFetch,
  { endpoint, threadId, corsProxy }: UseA2ATransportOptions,
): { a2aTransport: A2ATransport | null; getTransport: () => Promise<A2ATransport> } {
  const [a2aTransport, setA2aTransport] = React.useState<A2ATransport | null>(null);
  // The current (or next) transport, as a deferred promise: `getTransport()` awaits it, the build below
  // settles it. A caller that awaits across a rebuild stays attached to the same unsettled future, so the
  // next build resolves it rather than leaving it hung.
  const futureRef = React.useRef(new Future<A2ATransport>());

  const getTransport = React.useCallback(() => futureRef.current.promise, []);

  React.useEffect(() => {
    let cancelled = false;
    let created: A2ATransport | null = null;
    // A new build is starting. If the current future already settled (a previous build resolved, or
    // failed), arm a fresh one so `getTransport()` and the public handle wait for this build rather than
    // replaying a transport built with stale credentials (or re-throwing a stale error).
    if (futureRef.current.isResolved) {
      futureRef.current = new Future<A2ATransport>();
    }
    setA2aTransport(null);
    void (async () => {
      try {
        const { serverUrl } = await tokenSourceFetch();
        if (cancelled) {
          return;
        }
        created = new A2ATransport(
          serverUrl,
          async () => (await tokenSourceFetch()).participantToken,
          { endpoint, threadId, corsProxy },
        );
        setA2aTransport(created);
        futureRef.current.resolve?.(created);
      } catch (error) {
        if (cancelled) {
          return;
        }
        log.error('useA2ATransport: failed to build the transport', error);
        futureRef.current.reject?.(error);
      }
    })();
    return () => {
      cancelled = true;
      void created?.disconnect();
    };
  }, [tokenSourceFetch, endpoint, threadId, corsProxy]);

  return { a2aTransport, getTransport };
}

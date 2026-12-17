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
  { endpoint, threadId }: UseA2ATransportOptions,
): { a2aTransport: A2ATransport | null; getTransport: () => Promise<A2ATransport> } {
  const [a2aTransport, setA2aTransport] = React.useState<A2ATransport | null>(null);
  // The current (or next) transport, as a deferred promise: `getTransport()` awaits it, the build below
  // settles it. A caller that awaits across a rebuild stays attached to the same unsettled future, so the
  // next build resolves it rather than leaving it hung.
  const futureRef = React.useRef(new Future<A2ATransport>());

  const getTransport = React.useCallback(() => futureRef.current.promise, []);

  // The latest-built transport, disconnected only on unmount (below). A rebuild (the credentials,
  // endpoint, or requested thread changed) deliberately does NOT disconnect the previous transport:
  // `disconnect()` aborts its in-flight requests, which would cancel the send that just created a
  // thread the moment the app asks for that thread (which rebuilds the transport). A genuine thread
  // switch cancels the old send through the thread-action signal instead; an abandoned transport is
  // garbage-collected once its last request settles.
  const transportRef = React.useRef<A2ATransport | null>(null);

  React.useEffect(() => {
    let cancelled = false;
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
        const created = new A2ATransport(
          serverUrl,
          async () => (await tokenSourceFetch()).participantToken,
          { endpoint, threadId },
        );
        transportRef.current = created;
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
    };
  }, [tokenSourceFetch, endpoint, threadId]);

  // Disconnect the active transport (aborting any in-flight request) only when the hook unmounts, not
  // on every rebuild — see `transportRef`.
  React.useEffect(() => () => void transportRef.current?.disconnect(), []);

  return { a2aTransport, getTransport };
}

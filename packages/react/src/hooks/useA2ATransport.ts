import * as React from 'react';
import { log } from '@livekit/components-core';
import { decodeTokenPayload } from 'livekit-client';

import { A2ATransport } from '../a2a-transport/A2ATransport';
import { Future } from '../future';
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

/** @internal */
export type UseA2ATransportReturn = {
  /** The current transport; null while a build is in flight (or after one failed). */
  a2aTransport: A2ATransport | null;
  /** Resolves with the current transport, or waits for the next build. */
  getTransport: () => Promise<A2ATransport>;
  /**
   * The thread id named in the token the current transport was built from, or null if the token names
   * none. Kept from the previous build while a rebuild is in flight.
   */
  tokenThreadId: string | null;
  /** Why the latest build failed (e.g. the token fetch rejected); null otherwise. */
  error: Error | null;
};

/** The thread id an issued token dispatches its agent with, if any. */
function decodeTokenThreadId(participantToken: string): string | null {
  const payload = decodeTokenPayload(participantToken);
  return payload.roomConfig?.agents?.find((agent) => Boolean(agent.threadId))?.threadId ?? null;
}

/**
 * Own an `A2ATransport` built from a thread's token source. The transport needs a server url, which only
 * exists after an async token fetch, so it can't be a `useMemo`: an effect (keyed on `tokenSourceFetch`
 * and the transport's own options) fetches the credentials, builds a fresh transport from the resolved
 * server url + a token function, and stores it in state.
 *
 * The transport's thread is fixed when it is built: the requested `threadId` if there is one, else the
 * thread named in the token (a resumed thread), else — when a rebuild keeps the same requested thread —
 * the thread the previous transport established on its first send. A different thread means a new
 * transport. The token's thread is also returned (`tokenThreadId`), so `useThread` doesn't decode the
 * token a second time.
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
): UseA2ATransportReturn {
  const [a2aTransport, setA2aTransport] = React.useState<A2ATransport | null>(null);
  const [tokenThreadId, setTokenThreadId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<Error | null>(null);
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
  // The requested thread the latest transport was built for, so a rebuild can tell whether the
  // requested thread changed.
  const transportRequestedThreadIdRef = React.useRef<string | undefined>(undefined);

  React.useEffect(() => {
    let cancelled = false;
    // A new build is starting. If the current future already settled (a previous build resolved, or
    // failed), arm a fresh one so `getTransport()` and the public handle wait for this build rather than
    // replaying a transport built with stale credentials (or re-throwing a stale error).
    if (futureRef.current.isResolved) {
      futureRef.current = new Future<A2ATransport>();
    }
    setA2aTransport(null);
    setError(null);
    void (async () => {
      try {
        const { serverUrl, participantToken } = await tokenSourceFetch();
        if (cancelled) {
          return;
        }
        const decodedThreadId = decodeTokenThreadId(participantToken);
        // A rebuild for the same requested thread (e.g. another fetch option changed) stays on the
        // thread the previous transport established; a different requested thread does not inherit it.
        const previous = transportRef.current;
        const carriedThreadId =
          previous && transportRequestedThreadIdRef.current === threadId
            ? previous.threadId
            : undefined;
        const created = new A2ATransport(
          serverUrl,
          async () => (await tokenSourceFetch()).participantToken,
          { endpoint, threadId: threadId ?? decodedThreadId ?? carriedThreadId },
        );
        transportRef.current = created;
        transportRequestedThreadIdRef.current = threadId;
        setTokenThreadId(decodedThreadId);
        setA2aTransport(created);
        futureRef.current.resolve?.(created);
      } catch (err) {
        if (cancelled) {
          return;
        }
        log.error('useA2ATransport: failed to build the transport', err);
        setError(err instanceof Error ? err : new Error(String(err)));
        futureRef.current.reject?.(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tokenSourceFetch, endpoint, threadId]);

  // Disconnect the active transport (aborting any in-flight request) only when the hook unmounts, not
  // on every rebuild — see `transportRef`.
  React.useEffect(() => () => void transportRef.current?.disconnect(), []);

  return { a2aTransport, getTransport, tokenThreadId, error };
}

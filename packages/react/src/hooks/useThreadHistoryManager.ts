import * as React from 'react';
import type { ThreadMessage } from '../thread-client/thread-message';

import type { A2ATransport } from '../a2a-transport/A2ATransport';
import type { ThreadMessageStore } from './useThreadMessageStore';
import { threadOperationLock } from './useThreadList';

/** The default number of history items fetched per page (matches the Rust SDK). */
export const DEFAULT_THREAD_HISTORY_PAGE_SIZE = 100;

/**
 * The paging state of a thread's history, shared by every `useThreadMessages` of the thread. `olderCursor`
 * is the cursor of the next older page (null when there is none, or nothing has loaded yet).
 * @internal
 */
export type ThreadHistoryState =
  | { status: 'disabled'; olderCursor: null; error: null }
  | { status: 'idle'; olderCursor: null; error: null }
  | { status: 'loading'; olderCursor: null; error: null }
  | { status: 'ready'; olderCursor: string | null; error: null }
  | { status: 'loading-older'; olderCursor: string; error: null }
  | { status: 'refreshing'; olderCursor: string | null; error: null }
  | { status: 'error'; olderCursor: string | null; error: Error };

/** @beta */
export type ThreadHistoryRefreshOptions = {
  /**
   * `loaded` (the default) re-fetches as many pages as are currently loaded; `latest` resets paging and
   * re-fetches only the latest page. Either way the transcript is replaced by what the server returns.
   */
  mode?: 'loaded' | 'latest';
};

/**
 * A thread's history state plus the operations that drive it. Fetching is lazy: nothing is requested
 * until a consumer (`useThreadMessages`) mounts and registers (`enabled`).
 * @internal
 */
export type ThreadHistory = ThreadHistoryState & {
  /** Load the next older page and insert it ahead of the transcript. */
  loadOlder: () => Promise<void>;
  /** Re-fetch history and replace the transcript with it. */
  refresh: (options?: ThreadHistoryRefreshOptions) => Promise<void>;
  /**
   * Tell the history that the transport just created this thread (on the first send): there is nothing
   * older on the server, so it is marked loaded without a request. Called by `useThread`.
   */
  onThreadStarted: (threadId: string) => void;
};

type UseThreadHistoryOptions = {
  threadId: string | null;
  /** Resolves the thread's A2A transport (awaited before each history request). */
  getTransport: () => Promise<A2ATransport>;
  messageStore: Pick<ThreadMessageStore, 'prependMessages' | 'replaceMessages' | 'clear'>;
  /** Items per page; 0 disables history fetching. */
  pageSize: number;
  /** Only this partition's items; null for every partition's. */
  partition: string | null;
  /**
   * Whether any consumer (a mounted `useThreadMessages`) currently wants history. The latest-page load
   * stays dormant until this is true, so `useThread` alone never fetches. `useThread` drives it from a
   * reference count, so it falls back to false once the last consumer unmounts.
   */
  enabled: boolean;
};

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * Internal hook used by `useThread` to manage the thread's history paging — fetching pages and driving
 * the transcript's lifecycle across thread switches, so every `useThreadMessages` shares one state and
 * one set of requests. It does not store the messages themselves; that is `useThreadMessageStore`'s job.
 *
 * There is a single load path: one effect, keyed on the thread id, drives the latest-page load and the
 * transcript's lifecycle across thread switches. At most one request runs at a time (tracked by a lone
 * `AbortController`); superseding one aborts it, and each operation checks `signal.aborted` before
 * writing, so a stale result is dropped without any generation bookkeeping.
 * @internal
 */
export function useThreadHistoryManager({
  threadId,
  getTransport,
  messageStore,
  pageSize,
  partition,
  enabled,
}: UseThreadHistoryOptions): ThreadHistory {
  const { prependMessages, replaceMessages, clear } = messageStore;

  const [state, setStateRaw] = React.useState<ThreadHistoryState>(() =>
    pageSize > 0
      ? { status: 'idle', olderCursor: null, error: null }
      : { status: 'disabled', olderCursor: null, error: null },
  );
  // The operations read the current state synchronously (several can run in one tick), so mirror it.
  const stateRef = React.useRef(state);
  const setState = React.useCallback((next: ThreadHistoryState) => {
    stateRef.current = next;
    setStateRaw(next);
  }, []);

  // The latest inputs, read by the stable operations below. Assigned during render (not in an effect)
  // because a child's effect, such as useThreadMessages registering, runs before this hook's.
  const latestRef = React.useRef({ threadId, getTransport, pageSize, partition });
  latestRef.current = { threadId, getTransport, pageSize, partition };

  // How many pages are loaded (what a `loaded` refresh re-fetches).
  const pagesLoadedRef = React.useRef(0);
  // The single in-flight request's controller (latest-page load, loadOlder, or refresh). At most one
  // runs at a time; starting a new one aborts whatever it replaces, and the owning operation checks
  // `signal.aborted` before writing, so a superseded result is dropped (no generation counter needed).
  const inFlightRef = React.useRef<AbortController | null>(null);
  // The thread id the transport created on the first send, if any.
  const startedByTransportRef = React.useRef<string | null>(null);

  /** Abort whatever is in flight and install a fresh controller for a new operation. */
  const begin = React.useCallback((): AbortController => {
    inFlightRef.current?.abort();
    const controller = new AbortController();
    inFlightRef.current = controller;
    return controller;
  }, []);

  // Each page is fetched holding the read side of the thread operation lock (see
  // `threadOperationLock`), so it runs after a send already creating the thread. The transport is set
  // up first, outside the lock, so a slow token fetch doesn't hold up a send.
  const fetchPage = React.useCallback(async (cursor: string | undefined, signal: AbortSignal) => {
    const { getTransport, pageSize, partition } = latestRef.current;
    const transport = await getTransport();
    // Getting the transport can wait for a token fetch: don't send a request that was superseded
    // meanwhile.
    signal.throwIfAborted();
    const unlock = await threadOperationLock.lockRead();
    try {
      signal.throwIfAborted();
      return await transport.loadThreadMessagesPage({
        pageSize,
        cursor,
        agent: partition ?? undefined,
        signal,
      });
    } finally {
      unlock();
    }
  }, []);

  // The single driver of the latest-page load. Keyed on the thread id and partition (plus page size
  // and whether a consumer wants history): a thread switch resets paging here and, in the same run,
  // kicks off the new thread's load — so there is exactly one load path, with no second trigger racing it. Supersession
  // is handled by the lone AbortController, not a generation counter.
  const previousThreadIdRef = React.useRef(threadId);
  const previousPartitionRef = React.useRef(partition);
  React.useEffect(() => {
    const previousThreadId = previousThreadIdRef.current;
    previousThreadIdRef.current = threadId;
    const previousPartition = previousPartitionRef.current;
    previousPartitionRef.current = partition;

    // (a) Thread identity changed: drop the old thread's in-flight work, transcript, and paging.
    if (previousThreadId !== threadId) {
      inFlightRef.current?.abort();
      pagesLoadedRef.current = 0;
      const startedByTransport =
        previousThreadId === null &&
        threadId !== null &&
        startedByTransportRef.current === threadId;
      if (startedByTransport) {
        // The first send created this thread: the transcript already holds everything in it.
        pagesLoadedRef.current = 1;
        setState(
          pageSize > 0
            ? { status: 'ready', olderCursor: null, error: null }
            : { status: 'disabled', olderCursor: null, error: null },
        );
        return;
      }
      // A different thread: drop the previous thread's transcript, then become loadable again.
      clear();
      setState(
        pageSize > 0
          ? { status: 'idle', olderCursor: null, error: null }
          : { status: 'disabled', olderCursor: null, error: null },
      );
    } else if (previousPartition !== partition) {
      // Another partition of the same thread: its history replaces what's shown, as on a switch.
      inFlightRef.current?.abort();
      pagesLoadedRef.current = 0;
      clear();
      setState(
        pageSize > 0
          ? { status: 'idle', olderCursor: null, error: null }
          : { status: 'disabled', olderCursor: null, error: null },
      );
    } else if (pageSize <= 0 && stateRef.current.status !== 'disabled') {
      // Page size toggled to 0 on the same thread: disable, stopping any in-flight load.
      inFlightRef.current?.abort();
      setState({ status: 'disabled', olderCursor: null, error: null });
    } else if (pageSize > 0 && stateRef.current.status === 'disabled') {
      // Page size toggled from 0 to >0 on the same thread: become loadable again.
      setState({ status: 'idle', olderCursor: null, error: null });
    }

    // (b) The one place a latest-page load starts.
    if (!enabled || pageSize <= 0 || threadId === null) {
      return;
    }
    if (stateRef.current.status !== 'idle') {
      return;
    }

    const controller = begin();
    setState({ status: 'loading', olderCursor: null, error: null });
    void (async () => {
      try {
        const page = await fetchPage(undefined, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        // Prepend, so history lands ahead of anything that arrived live in the meantime.
        prependMessages(page.messages);
        pagesLoadedRef.current = 1;
        setState({ status: 'ready', olderCursor: page.olderCursor, error: null });
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        setState({ status: 'error', olderCursor: null, error: toError(err) });
      } finally {
        if (inFlightRef.current === controller) {
          inFlightRef.current = null;
        }
      }
    })();

    // Abort this load on a thread or partition switch, page-size change, or unmount.
    return () => controller.abort();
  }, [threadId, partition, pageSize, enabled, begin, fetchPage, prependMessages, clear, setState]);

  // Abort anything in flight on unmount (covers a loadOlder/refresh running when the thread unmounts).
  React.useEffect(() => () => inFlightRef.current?.abort(), []);

  const loadOlder = React.useCallback(async (): Promise<void> => {
    const current = stateRef.current;
    // Only page back from a settled state; `loading`/`loading-older`/`refreshing` already own the
    // single in-flight slot, so this keeps requests from running in parallel.
    if (current.status !== 'ready' && current.status !== 'error') {
      return;
    }
    const cursor = current.olderCursor;
    if (cursor === null) {
      return;
    }

    // `begin()` and the first `setState` run synchronously (before the first `await`), so taking the
    // single in-flight slot still races correctly against a concurrent caller.
    const controller = begin();
    setState({ status: 'loading-older', olderCursor: cursor, error: null });
    try {
      const page = await fetchPage(cursor, controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      prependMessages(page.messages);
      pagesLoadedRef.current += 1;
      setState({ status: 'ready', olderCursor: page.olderCursor, error: null });
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      // Keep the cursor, so calling loadOlder again retries the same page.
      setState({ status: 'error', olderCursor: cursor, error: toError(err) });
    } finally {
      if (inFlightRef.current === controller) {
        inFlightRef.current = null;
      }
    }
  }, [begin, fetchPage, prependMessages, setState]);

  const refresh = React.useCallback(
    async (options: ThreadHistoryRefreshOptions = {}): Promise<void> => {
      const current = stateRef.current;
      if (current.status === 'disabled' || latestRef.current.threadId === null) {
        return;
      }
      const pageCount =
        (options.mode ?? 'loaded') === 'latest' ? 1 : Math.max(pagesLoadedRef.current, 1);
      // Keep the cursor of what is on screen while the refresh runs.
      const previousCursor = current.olderCursor;

      // A refresh supersedes anything in flight. `begin()` and the first `setState` run synchronously
      // (before the first `await`), so this claims the single in-flight slot before any page is fetched.
      const controller = begin();
      setState({ status: 'refreshing', olderCursor: previousCursor, error: null });
      try {
        // Pages arrive newest first, each oldest-first within itself.
        const pages: Array<Array<ThreadMessage>> = [];
        let cursor: string | undefined;
        let olderCursor: string | null = null;
        for (let i = 0; i < pageCount; i += 1) {
          const page = await fetchPage(cursor, controller.signal);
          if (controller.signal.aborted) {
            return;
          }
          pages.push(page.messages);
          olderCursor = page.olderCursor;
          if (olderCursor === null) {
            break;
          }
          cursor = olderCursor;
        }
        replaceMessages(pages.reverse().flat());
        pagesLoadedRef.current = pages.length;
        setState({ status: 'ready', olderCursor, error: null });
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        // The transcript is untouched (it is only replaced on success).
        setState({ status: 'error', olderCursor: previousCursor, error: toError(err) });
      } finally {
        if (inFlightRef.current === controller) {
          inFlightRef.current = null;
        }
      }
    },
    [begin, fetchPage, replaceMessages, setState],
  );

  const onThreadStarted = React.useCallback((startedThreadId: string) => {
    startedByTransportRef.current = startedThreadId;
  }, []);

  return React.useMemo(
    () => ({ ...state, loadOlder, refresh, onThreadStarted }),
    [state, loadOlder, refresh, onThreadStarted],
  );
}

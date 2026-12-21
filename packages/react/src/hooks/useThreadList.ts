import * as React from 'react';
import { log } from '@livekit/components-core';
import type {
  TokenSourceConfigurable,
  TokenSourceFixed,
  TokenSourceFetchOptions,
} from 'livekit-client';

import { ReadWriteLock } from '../a2a-transport/utils';
import {
  type AgentThread,
  type ThreadClientPage,
  ThreadClientError,
  ThreadClientErrorReason,
} from '../thread-client/ThreadClient';
import { TokenFetchTimeoutError, useThreadTokenSourceFetch } from './useThreadTokenSourceFetch';
import { useThreadClient } from './useThreadClient';

/**
 * Orders page loads against sends. Page loads (the thread list's, and a thread's history) take the
 * shared (read) side, so they run in parallel; a thread's send takes the exclusive (write) side while it
 * creates a thread. So a refresh that starts while a send is creating a thread waits for it, and sees
 * the new thread instead of a snapshot from before it existed; and a send waits for the page loads
 * already in flight.
 *
 * @internal
 */
export const threadOperationLock = new ReadWriteLock();

/** @beta */
export enum ThreadListErrorReason {
  /**
   * The list's credentials couldn't be fetched: the token source failed (for example, its endpoint
   * refused to mint a token for this user). `cause` is the `CredentialsFailed` {@link ThreadClientError},
   * whose own `cause` is the token source's error.
   */
  CredentialsFailed = 0,
  /**
   * The Public API request failed. `cause` is the {@link ThreadClientError}; check its `reason` for
   * things like `PermissionDenied`.
   */
  RequestFailed = 1,
  /**
   * The token source didn't respond in time. `cause` is the `CredentialsFailed`
   * {@link ThreadClientError}, whose own `cause` is the {@link TokenFetchTimeoutError}.
   */
  TokenFetchTimedOut = 2,
}

/**
 * An error from {@link useThreadList}: its `error` when `status` is `error`, and the rejection of a
 * failed `refresh` / `loadMore`. The {@link ThreadClientError} that caused it is on `cause`.
 * @beta
 */
export class ThreadListError<
  Reason extends ThreadListErrorReason = ThreadListErrorReason,
> extends Error {
  readonly reason: Reason;
  readonly reasonName: string;
  declare readonly cause: ThreadClientError;

  constructor(reason: Reason, message: string, options: { cause: ThreadClientError }) {
    super(message, options);
    this.name = 'ThreadListError';
    this.reason = reason;
    this.reasonName = ThreadListErrorReason[reason];
  }

  /** The list's credentials couldn't be fetched. */
  static credentialsFailed(
    cause: ThreadClientError,
  ): ThreadListError<ThreadListErrorReason.CredentialsFailed> {
    return new ThreadListError(
      ThreadListErrorReason.CredentialsFailed,
      `useThreadList: ${cause.message}`,
      { cause },
    );
  }

  /** The Public API request failed. */
  static requestFailed(
    cause: ThreadClientError,
  ): ThreadListError<ThreadListErrorReason.RequestFailed> {
    return new ThreadListError(
      ThreadListErrorReason.RequestFailed,
      `useThreadList: ${cause.message}`,
      {
        cause,
      },
    );
  }

  /** The token source didn't respond in time. */
  static tokenFetchTimedOut(
    cause: ThreadClientError,
  ): ThreadListError<ThreadListErrorReason.TokenFetchTimedOut> {
    return new ThreadListError(
      ThreadListErrorReason.TokenFetchTimedOut,
      `useThreadList: ${cause.message}`,
      { cause },
    );
  }
}

type UseThreadListCommonOptions = {
  /**
   * The scope whose threads to list (required by the Public API). Defaults to the issued token's
   * `agentThread` grant scope, or else its identity (`sub`), which is what a token endpoint typically
   * mints as that scope — so the common "list my threads" case needs no `scope`. Overridable.
   */
  scope?: string;
  /** Threads fetched per page (the list `limit`); omit to let the server choose. */
  pageSize?: number;
  /**
   * Overrides the Public API base URL the list is read from, which is otherwise derived from the
   * credentials' server url (e.g. to point at a local mock).
   */
  publicApiUrl?: string;
};

/**
 * With a configurable token source, the remaining options are `TokenSourceFetchOptions` and flow to the
 * token fetch (e.g. `participantIdentity`, which the endpoint typically turns into the `agentThread`
 * scope). With a fixed source there are none.
 * @beta
 */
export type UseThreadListConfigurableOptions = UseThreadListCommonOptions & TokenSourceFetchOptions;
/** @beta */
export type UseThreadListFixedOptions = UseThreadListCommonOptions;

type UseThreadListCommon = {
  /** The listed threads, newest first; grows as `loadMore` pages further back. */
  threads: Array<AgentThread>;
  /**
   * Fetch the next page and append it. Does nothing unless `status` is `ready` or `error` (a retry)
   * and `hasMore` is true.
   * Rejects if the page can't be fetched (the error is also on `error`).
   */
  loadMore: () => Promise<void>;
  /**
   * Re-fetch from the first page and replace `threads`. Keeps the current list on screen while running.
   * Rejects if the page can't be fetched (the error is also on `error`).
   */
  refresh: () => Promise<void>;
  /**
   * Add a just-started thread to the top of the list immediately (then fill in its details from the
   * list's first page), so a thread created elsewhere on the page shows up without waiting for a
   * refresh. A no-op if it is already listed. Its signature matches `ThreadEvent.ThreadStarted`, so
   * it wires up in one line:
   *
   * ```ts
   * useEvents(thread, ThreadEvent.ThreadStarted, threadList.optimisticPrepend);
   * ```
   */
  optimisticPrepend: (threadId: string) => void;
};

/** The first page is being fetched; `threads` is empty. */
type UseThreadListLoading = UseThreadListCommon & {
  status: 'loading';
  hasMore: false;
  error: null;
};
/** A page is loaded. `hasMore` says whether `loadMore` can page further back. */
type UseThreadListReady = UseThreadListCommon & { status: 'ready'; hasMore: boolean; error: null };
/** The next page is being fetched (after `loadMore`); the loaded threads stay on screen. */
type UseThreadListLoadingMore = UseThreadListCommon & {
  status: 'loading-more';
  hasMore: true;
  error: null;
};
/** The list is being re-fetched from the start (after `refresh`); the current threads stay on screen. */
type UseThreadListRefreshing = UseThreadListCommon & {
  status: 'refreshing';
  hasMore: boolean;
  error: null;
};
/** The last request failed. `threads` keeps whatever had loaded; `refresh`/`loadMore` retry. */
type UseThreadListError = UseThreadListCommon & {
  status: 'error';
  hasMore: boolean;
  error: ThreadListError;
};

/** @beta */
export type UseThreadListReturn =
  | UseThreadListLoading
  | UseThreadListReady
  | UseThreadListLoadingMore
  | UseThreadListRefreshing
  | UseThreadListError;

type ListStateCommon = {
  threads: Array<AgentThread>;
  /** The cursor of the next page (null = no more). */
  nextPageToken: string | null;
};

/** The hook's internal paging state. `error` is set only when `status` is `error`. */
type ListState =
  | (ListStateCommon & { status: Exclude<UseThreadListReturn['status'], 'error'>; error: null })
  | (ListStateCommon & { status: 'error'; error: ThreadListError });

/** The `ThreadListError` for a failed page load. */
function pageLoadError(err: unknown): ThreadListError {
  // Every failure from setting up or calling the client is a `ThreadClientError`.
  let cause: ThreadClientError;
  if (err instanceof ThreadClientError) {
    cause = err;
  } else {
    cause = new ThreadClientError(0, ThreadClientErrorReason.Unknown, String(err), { cause: err });
  }
  if (cause.reason !== ThreadClientErrorReason.CredentialsFailed) {
    return ThreadListError.requestFailed(cause);
  }
  if (cause.cause instanceof TokenFetchTimeoutError) {
    return ThreadListError.tokenFetchTimedOut(cause);
  }
  return ThreadListError.credentialsFailed(cause);
}

/** Append `incoming` to `existing`, dropping any thread already present (deduped by `threadId`). */
function mergeThreads(
  existing: Array<AgentThread>,
  incoming: Array<AgentThread>,
): Array<AgentThread> {
  const seen = new Set(existing.map((thread) => thread.threadId));
  return existing.concat(incoming.filter((thread) => !seen.has(thread.threadId)));
}

/**
 * List a scope's threads (`AT_…`) from the LiveKit Cloud Public API. The first page loads on mount;
 * `loadMore()` appends the next page and `hasMore` says whether more exist (infinite-scroll / append
 * paging, matching the forward-cursor API). `refresh()` re-fetches from the start. Wraps
 * {@link ThreadClient.list}.
 * @beta
 */
export function useThreadList(
  tokenSource: TokenSourceConfigurable,
  options?: UseThreadListConfigurableOptions,
): UseThreadListReturn;
/** @beta */
export function useThreadList(
  tokenSource: TokenSourceFixed,
  options?: UseThreadListFixedOptions,
): UseThreadListReturn;
export function useThreadList(
  tokenSource: TokenSourceConfigurable | TokenSourceFixed,
  options: UseThreadListConfigurableOptions | UseThreadListFixedOptions = {},
): UseThreadListReturn {
  const {
    scope: scopeOption,
    pageSize,
    publicApiUrl,
    // The rest are the token fetch options (configurable source); the shared hook below keeps the fetch
    // referentially stable and fed with their latest values, so the query keys only on the primitives
    // below, not on this object's identity (which changes every render).
    ...unstableRestOptions
  } = options;

  // A single fetch over the token source, fed with the latest fetch options; its identity changes only
  // when the source or a fetch-option leaf changes. `useThreadClient` builds (and rebuilds) the client
  // from it: the server url once, a fresh token per request. The scope defaults inside the client (the
  // token's `agentThread` scope / `sub`).
  const tokenSourceFetch = useThreadTokenSourceFetch(tokenSource, unstableRestOptions);
  const { getClient } = useThreadClient(tokenSourceFetch, { publicApiUrl });

  const [state, setStateRaw] = React.useState<ListState>({
    status: 'loading',
    threads: [],
    nextPageToken: null,
    error: null,
  });
  // The callbacks read the current state synchronously (e.g. loadMore's cursor), so mirror it.
  const stateRef = React.useRef(state);
  const setState = React.useCallback((next: ListState) => {
    stateRef.current = next;
    setStateRaw(next);
  }, []);

  // The latest list inputs, read by the stable callbacks below (not a query re-run trigger on their own).
  const latestRef = React.useRef({ scopeOption, pageSize });
  latestRef.current = { scopeOption, pageSize };

  // Fetch a page, holding the read side of the thread operation lock (see `threadOperationLock`) for
  // the request. The client is set up first, outside the lock, so a slow token fetch doesn't hold up
  // a send.
  const fetchPage = React.useCallback(
    async ({ cursor, signal }: { cursor?: string; signal: AbortSignal }) => {
      const { scopeOption, pageSize } = latestRef.current;
      const client = await getClient();
      // Getting the client can wait for a token fetch: don't send a request that was superseded (or
      // unmounted) meanwhile.
      signal.throwIfAborted();
      const unlock = await threadOperationLock.lockRead();
      try {
        signal.throwIfAborted();
        return await client.list(
          { scope: scopeOption, pageToken: cursor, limit: pageSize },
          { signal },
        );
      } finally {
        unlock();
      }
    },
    [getClient],
  );

  // The in-flight first-page load's controller. Aborted when the query changes, the list unmounts, or a
  // refresh replaces the list.
  const firstPageControllerRef = React.useRef<AbortController | null>(null);

  // Which query the list is showing: bumped each time it reloads for a new query (below), so a result
  // fetched for an earlier query can tell it no longer applies.
  const queryGenerationRef = React.useRef(0);

  // Load the first page on mount, and whenever the query identity changes (reload from the start). The
  // client itself is rebuilt by `useThreadClient` on the same inputs, so `fetchPage` picks up the new one.
  React.useEffect(() => {
    queryGenerationRef.current += 1;
    const controller = new AbortController();
    firstPageControllerRef.current = controller;
    setState({ status: 'loading', threads: [], nextPageToken: null, error: null });
    void (async () => {
      let page: ThreadClientPage<AgentThread>;
      try {
        page = await fetchPage({ signal: controller.signal });
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        setState({ status: 'error', threads: [], nextPageToken: null, error: pageLoadError(err) });
        return;
      } finally {
        if (firstPageControllerRef.current === controller) {
          firstPageControllerRef.current = null;
        }
      }
      if (controller.signal.aborted) {
        return;
      }
      setState({
        status: 'ready',
        threads: page.results,
        nextPageToken: page.nextPageToken,
        error: null,
      });
    })();
    return () => controller.abort();
    // Re-run on the query identity: the token fetch (`tokenSourceFetch`, which changes with the source or
    // a fetch-option leaf) and the list's own options. Call `refresh()` to pick up a changed credential
    // without remounting.
  }, [tokenSourceFetch, scopeOption, pageSize, publicApiUrl, fetchPage, setState]);

  // The in-flight `loadMore` request's controller, or null when there is none. Aborted when a refresh
  // replaces the list, the query changes, or the list unmounts.
  const loadMoreControllerRef = React.useRef<AbortController | null>(null);
  React.useEffect(
    () => () => loadMoreControllerRef.current?.abort(),
    [tokenSourceFetch, scopeOption, pageSize, publicApiUrl],
  );

  const loadMore = React.useCallback(async (): Promise<void> => {
    const current = stateRef.current;
    // Only page further from a settled state: while the list is `loading`, `loading-more` or
    // `refreshing`, a request is already in flight.
    if (current.status !== 'ready' && current.status !== 'error') {
      return;
    }
    const cursor = current.nextPageToken;
    if (cursor === null) {
      return;
    }

    const controller = new AbortController();
    loadMoreControllerRef.current = controller;
    setState({ ...current, status: 'loading-more', error: null });
    let page: ThreadClientPage<AgentThread>;
    try {
      page = await fetchPage({ cursor, signal: controller.signal });
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      // Keep the cursor so loadMore retries the same page.
      const error = pageLoadError(err);
      setState({ ...stateRef.current, status: 'error', error });
      throw error;
    } finally {
      if (loadMoreControllerRef.current === controller) {
        loadMoreControllerRef.current = null;
      }
    }
    if (controller.signal.aborted) {
      return;
    }
    setState({
      status: 'ready',
      threads: mergeThreads(stateRef.current.threads, page.results),
      nextPageToken: page.nextPageToken,
      error: null,
    });
  }, [fetchPage, setState]);

  // The in-flight `refresh` request's controller, or null when there is none. Aborted when another
  // refresh replaces it, the query changes, or the list unmounts.
  const refreshControllerRef = React.useRef<AbortController | null>(null);
  React.useEffect(
    () => () => refreshControllerRef.current?.abort(),
    [tokenSourceFetch, scopeOption, pageSize, publicApiUrl],
  );

  const refresh = React.useCallback(async (): Promise<void> => {
    const previous = stateRef.current;
    // The refresh replaces the list, so a first-page load, a previous refresh or a loadMore still in
    // flight is moot. (Page loads run in parallel, so one left running could land after this one.)
    firstPageControllerRef.current?.abort();
    refreshControllerRef.current?.abort();
    loadMoreControllerRef.current?.abort();
    const controller = new AbortController();
    refreshControllerRef.current = controller;
    // Keep the current list on screen while refreshing (replaced only on success).
    setState({ ...previous, status: 'refreshing', error: null });
    let page: ThreadClientPage<AgentThread>;
    try {
      page = await fetchPage({ signal: controller.signal });
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      const error = pageLoadError(err);
      setState({ ...stateRef.current, status: 'error', error });
      throw error;
    } finally {
      if (refreshControllerRef.current === controller) {
        refreshControllerRef.current = null;
      }
    }
    if (controller.signal.aborted) {
      return;
    }
    setState({
      status: 'ready',
      threads: page.results,
      nextPageToken: page.nextPageToken,
      error: null,
    });
  }, [fetchPage, setState]);

  // The controllers of `optimisticPrepend`'s in-flight detail fetches. Aborted when the query changes
  // (the details are for the query being left) or the list unmounts.
  const prependControllersRef = React.useRef(new Set<AbortController>());
  React.useEffect(() => {
    // The set is never replaced, so reading it here is the same as reading it at cleanup.
    const prependControllers = prependControllersRef.current;
    return () => {
      for (const controller of prependControllers) {
        controller.abort();
      }
      prependControllers.clear();
    };
  }, [tokenSourceFetch, scopeOption, pageSize, publicApiUrl]);

  const optimisticPrepend = React.useCallback(
    (threadId: string): void => {
      if (stateRef.current.threads.some((thread) => thread.threadId === threadId)) {
        return;
      }
      // Show a stub at the top right away (the id alone renders a row); fill in the rest below.
      const stub: AgentThread = {
        threadId,
        scope: null,
        attributes: null,
        createdAt: null,
        lastActive: null,
        expiresAt: null,
        idleTtl: null,
        databaseId: null,
      };
      setState({ ...stateRef.current, threads: [stub, ...stateRef.current.threads] });
      const queryGeneration = queryGenerationRef.current;
      // Fill in the thread's details from the first page of the list, where a thread that has just
      // started is. Not with `client.get`: a list token names no thread ids, and the API only returns
      // a single thread to a token that names it. Independent of the paging controller, and keyed off
      // the latest state (via stateRef), so a concurrent refresh/loadMore can't lose it.
      // Like any page load, it takes the read side of the thread operation lock, so it waits for the
      // send that started the thread to release the write side.
      const controller = new AbortController();
      prependControllersRef.current.add(controller);
      void fetchPage({ signal: controller.signal })
        .then((page) => {
          if (queryGenerationRef.current !== queryGeneration) {
            // The list now shows another query (its reload dropped the stub): this thread may not
            // belong in it.
            log.debug(
              'useThreadList: dropping the details of a thread prepended to a previous query',
              {
                threadId,
              },
            );
            return;
          }
          const thread = page.results.find((listed) => listed.threadId === threadId);
          if (!thread) {
            // Not on the first page: keep the stub.
            return;
          }
          const threads = stateRef.current.threads;
          const index = threads.findIndex((existing) => existing.threadId === threadId);
          let nextThreads: Array<AgentThread>;
          if (index >= 0) {
            // Replace the stub where it is.
            nextThreads = threads.slice();
            nextThreads[index] = thread;
          } else {
            // The stub is gone (e.g. a refresh replaced the list): add the thread back at the top.
            nextThreads = [thread, ...threads];
          }
          setState({ ...stateRef.current, threads: nextThreads });
        })
        .catch((err) => {
          if (controller.signal.aborted) {
            log.debug(
              'useThreadList: stopped filling in a prepended thread: the query changed or the list unmounted',
              { threadId },
            );
            return;
          }
          // Keep the stub: the thread exists even if its details couldn't be fetched right now.
          log.error('useThreadList: failed to fill in an optimistically prepended thread', err);
        })
        .finally(() => prependControllersRef.current.delete(controller));
    },
    [fetchPage, setState],
  );

  return React.useMemo((): UseThreadListReturn => {
    const common: UseThreadListCommon = {
      threads: state.threads,
      loadMore,
      refresh,
      optimisticPrepend,
    };
    const hasMore = state.nextPageToken !== null;
    switch (state.status) {
      case 'loading':
        return { ...common, status: 'loading', hasMore: false, error: null };
      case 'ready':
        return { ...common, status: 'ready', hasMore, error: null };
      case 'loading-more':
        return { ...common, status: 'loading-more', hasMore: true, error: null };
      case 'refreshing':
        return { ...common, status: 'refreshing', hasMore, error: null };
      case 'error':
        return { ...common, status: 'error', hasMore, error: state.error };
      default: {
        // Fails to compile if a new list status is added but not mapped above.
        const unhandled: never = state;
        throw new Error(`Unhandled thread list status: ${JSON.stringify(unhandled)}`);
      }
    }
  }, [state, loadMore, refresh, optimisticPrepend]);
}

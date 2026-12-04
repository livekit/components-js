import * as React from 'react';
import {
  TokenSourceConfigurable,
  TokenSourceFixed,
  TokenSourceFetchOptions,
  decodeTokenPayload,
} from 'livekit-client';

import { ThreadClient, type AgentThread } from '../thread-client/ThreadClient';

type UseThreadListCommonOptions = {
  /**
   * The scope whose threads to list (required by the Public API). Defaults to the issued token's
   * identity (`sub`), which is what a token endpoint typically mints as the `agentThread` scope — so the
   * common "list my threads" case needs no `scope`. Overridable.
   */
  scope?: string;
  /** Threads fetched per page (the list `limit`); omit to let the server choose. */
  pageSize?: number;
  /**
   * Overrides the Public API base URL the list is read from, which is otherwise derived from the
   * credentials' server url (e.g. to point at a local mock).
   */
  publicApiUrl?: string;
  /**
   * TEMPORARY: route the list request through a cors-anywhere-style proxy (`${corsProxy}/<original url>`),
   * so it works from a browser before the Public API sends CORS headers. Same semantics as
   * `useThread`'s `corsProxy`. Remove once CORS lands server-side.
   */
  corsProxy?: string;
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
  /** Fetch the next page and append it. Does nothing unless `status` is `ready` and `hasMore` is true. */
  loadMore: () => Promise<void>;
  /** Re-fetch from the first page and replace `threads`. Keeps the current list on screen while running. */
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
type UseThreadListLoading = UseThreadListCommon & { status: 'loading'; hasMore: false; error: null };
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
type UseThreadListError = UseThreadListCommon & { status: 'error'; hasMore: boolean; error: Error };

/** @beta */
export type UseThreadListReturn =
  | UseThreadListLoading
  | UseThreadListReady
  | UseThreadListLoadingMore
  | UseThreadListRefreshing
  | UseThreadListError;

/** The hook's internal paging state. `nextPageToken` is the cursor of the next page (null = no more). */
type ListState = {
  status: 'loading' | 'ready' | 'loading-more' | 'refreshing' | 'error';
  threads: Array<AgentThread>;
  nextPageToken: string | null;
  error: Error | null;
};

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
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
 * List a scope's threads (`AT_…`) from the LiveKit Cloud Public API. Eager (like react-query's
 * `useQuery`): the first page loads on mount; `loadMore()` appends the next page and `hasMore` says
 * whether more exist (infinite-scroll / append paging, matching the forward-cursor API). `refresh()`
 * re-fetches from the start. Wraps {@link ThreadClient.list}.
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
    corsProxy,
    // The rest are the token fetch options (configurable source); read from a ref so the query keys only
    // on the primitives below, not on this object's identity (which changes every render).
    ...fetchOptions
  } = options as UseThreadListConfigurableOptions;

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

  // The latest inputs, read by the stable callbacks below.
  const latestRef = React.useRef({
    tokenSource,
    scopeOption,
    pageSize,
    publicApiUrl,
    corsProxy,
    fetchOptions,
  });
  latestRef.current = { tokenSource, scopeOption, pageSize, publicApiUrl, corsProxy, fetchOptions };

  // The single in-flight request's controller (first page, loadMore, or refresh). Starting a new
  // operation aborts whatever it replaces; each operation checks `signal.aborted` before writing.
  const inFlightRef = React.useRef<AbortController | null>(null);
  const begin = React.useCallback((): AbortController => {
    inFlightRef.current?.abort();
    const controller = new AbortController();
    inFlightRef.current = controller;
    return controller;
  }, []);

  // The ThreadClient + resolved scope, built lazily from the token on first use and reused by every
  // operation. Reset (null) whenever the query identity changes, so it is rebuilt against the new inputs.
  const clientRef = React.useRef<{ client: ThreadClient; scope: string } | null>(null);
  const ensureClient = React.useCallback(async (): Promise<{ client: ThreadClient; scope: string }> => {
    if (clientRef.current) {
      return clientRef.current;
    }
    const { tokenSource, scopeOption, publicApiUrl, corsProxy } = latestRef.current;
    const fetchCredentials = () =>
      tokenSource instanceof TokenSourceConfigurable
        ? tokenSource.fetch(latestRef.current.fetchOptions)
        : tokenSource.fetch();
    const credentials = await fetchCredentials();
    const scope = scopeOption ?? decodeTokenPayload(credentials.participantToken).sub;
    if (!scope) {
      throw new Error(
        'useThreadList: no `scope` was provided and the issued token has no `sub` to default it from.',
      );
    }
    const client = new ThreadClient(
      credentials.serverUrl,
      async () => (await fetchCredentials()).participantToken,
      { baseUrl: publicApiUrl, corsProxy },
    );
    clientRef.current = { client, scope };
    return clientRef.current;
  }, []);

  const fetchPage = React.useCallback(
    (cursor: string | undefined, signal?: AbortSignal) =>
      ensureClient().then(({ client, scope }) =>
        client.list({ scope, pageToken: cursor, limit: latestRef.current.pageSize }, signal),
      ),
    [ensureClient],
  );

  // Load the first page on mount, and whenever the query identity changes (reset + reload from the start).
  React.useEffect(() => {
    clientRef.current = null;
    const controller = begin();
    setState({ status: 'loading', threads: [], nextPageToken: null, error: null });
    void (async () => {
      try {
        const page = await fetchPage(undefined, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        setState({
          status: 'ready',
          threads: page.results,
          nextPageToken: page.nextPageToken,
          error: null,
        });
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        setState({ status: 'error', threads: [], nextPageToken: null, error: toError(err) });
      }
    })();
    return () => controller.abort();
    // `fetchOptions` is intentionally not a dependency (read via ref); the query re-runs on the
    // primitives that define it. Call `refresh()` to pick up a changed credential without remounting.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenSource, scopeOption, pageSize, publicApiUrl, corsProxy, begin, fetchPage, setState]);

  const loadMore = React.useCallback((): Promise<void> => {
    const current = stateRef.current;
    // Only page further from a settled state; `loading`/`loading-more`/`refreshing` already own the
    // single in-flight slot, so this keeps requests from running in parallel.
    if (current.status !== 'ready' && current.status !== 'error') {
      return Promise.resolve();
    }
    const cursor = current.nextPageToken;
    if (cursor === null) {
      return Promise.resolve();
    }

    const controller = begin();
    setState({ ...current, status: 'loading-more', error: null });
    return (async () => {
      try {
        const page = await fetchPage(cursor, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        setState({
          status: 'ready',
          threads: mergeThreads(stateRef.current.threads, page.results),
          nextPageToken: page.nextPageToken,
          error: null,
        });
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        // Keep the cursor so loadMore retries the same page.
        setState({ ...stateRef.current, status: 'error', error: toError(err) });
      }
    })();
  }, [begin, fetchPage, setState]);

  const refresh = React.useCallback((): Promise<void> => {
    const previous = stateRef.current;
    const controller = begin();
    // Keep the current list on screen while refreshing (replaced only on success).
    setState({ ...previous, status: 'refreshing', error: null });
    return (async () => {
      try {
        const page = await fetchPage(undefined, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        setState({
          status: 'ready',
          threads: page.results,
          nextPageToken: page.nextPageToken,
          error: null,
        });
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        setState({ ...stateRef.current, status: 'error', error: toError(err) });
      }
    })();
  }, [begin, fetchPage, setState]);

  const optimisticPrepend = React.useCallback(
    (threadId: string): void => {
      if (!threadId || stateRef.current.threads.some((thread) => thread.threadId === threadId)) {
        return;
      }
      // Show a stub at the top right away (the id alone renders a row); fill in the rest below.
      const stub: AgentThread = { threadId };
      setState({ ...stateRef.current, threads: [stub, ...stateRef.current.threads] });
      // Fill in the thread's details from the first page of the list, where a thread that has just
      // started is. Not with `client.get`: a list token names no thread ids, and the API only returns
      // a single thread to a token that names it. Independent of the paging controller, and keyed off
      // the latest state (via stateRef), so a concurrent refresh/loadMore can't lose it.
      void fetchPage(undefined)
        .then((page) => {
          const thread = page.results.find((listed) => listed.threadId === threadId);
          if (!thread) {
            // Not on the first page: keep the stub.
            return;
          }
          const threads = stateRef.current.threads;
          const index = threads.findIndex((existing) => existing.threadId === threadId);
          setState({
            ...stateRef.current,
            threads:
              index >= 0
                ? threads.map((existing, i) => (i === index ? thread : existing))
                : [thread, ...threads],
          });
        })
        .catch(() => {
          // Keep the stub: the thread exists even if its details couldn't be fetched right now.
        });
    },
    [fetchPage, setState],
  );

  // Abort anything in flight on unmount.
  React.useEffect(() => () => inFlightRef.current?.abort(), []);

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
        return { ...common, status: 'error', hasMore, error: state.error as Error };
    }
  }, [state, loadMore, refresh, optimisticPrepend]);
}

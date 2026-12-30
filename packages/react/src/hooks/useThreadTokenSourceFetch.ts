import * as React from 'react';
import {
  TokenSourceConfigurable,
  type TokenSourceFixed,
  type TokenSourceFetchOptions,
  type TokenSourceResponseObject,
  areTokenSourceFetchOptionsEqual,
} from 'livekit-client';

/**
 * A callback that fetches credentials from a thread's token source using the caller's latest token fetch
 * options. `force` bypasses the source's cache (re-mints the token).
 * @internal
 */
export type ThreadTokenSourceFetch = (force?: boolean) => Promise<TokenSourceResponseObject>;

const EMPTY_FETCH_OPTIONS: TokenSourceFetchOptions = {};

/**
 * How long a token fetch may take before it fails. Without a bound, a token endpoint that hangs would
 * leave a thread loading forever, and hold up everything waiting on its credentials.
 */
const TOKEN_FETCH_TIMEOUT_MILLISECONDS = 15_000;

/**
 * A thread's token source didn't respond within the time allowed for a token fetch.
 * @beta
 */
export class TokenFetchTimeoutError extends Error {
  readonly timeoutMilliseconds: number;

  constructor(timeoutMilliseconds: number) {
    super(`The token source didn't respond within ${timeoutMilliseconds}ms`);
    this.name = 'TokenFetchTimeoutError';
    this.timeoutMilliseconds = timeoutMilliseconds;
  }
}

/**
 * Wrap a thread's token source in a single fetch callback, which fails with a
 * {@link TokenFetchTimeoutError} if the source doesn't respond in time. Both `useThread` (for its transport and its
 * decode-on-mount) and `useThreadList` (for its `ThreadClient`) build on a token source this way.
 *
 * The returned callback's identity is stable across renders, and changes only when the token source or a
 * leaf of the token fetch options changes. That makes it a meaningful hook dependency: a consumer that
 * builds something from it (a transport, a client) lists it as a dependency and rebuilds exactly when the
 * credentials it would fetch would differ — not on every render. A fixed source takes no fetch options.
 *
 * @internal
 */
export function useThreadTokenSourceFetch(
  tokenSource: TokenSourceConfigurable | TokenSourceFixed,
  unstableRestOptions: TokenSourceFetchOptions,
): ThreadTokenSourceFetch {
  // Deep-memoize the options so the callback below changes identity only when a leaf actually changes.
  // Mutating a ref during render for this derived-cache is a supported, idempotent pattern (safe under
  // strict-mode double render). `areTokenSourceFetchOptionsEqual` compares the known token-fetch keys
  // (and throws on an unknown one, surfacing a bad option early).
  const nextOptions =
    tokenSource instanceof TokenSourceConfigurable ? unstableRestOptions : EMPTY_FETCH_OPTIONS;
  const optionsRef = React.useRef<TokenSourceFetchOptions>(nextOptions);
  if (!areTokenSourceFetchOptionsEqual(optionsRef.current, nextOptions)) {
    optionsRef.current = nextOptions;
  }
  const options = optionsRef.current;

  return React.useCallback<ThreadTokenSourceFetch>(
    (force) =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new TokenFetchTimeoutError(TOKEN_FETCH_TIMEOUT_MILLISECONDS));
        }, TOKEN_FETCH_TIMEOUT_MILLISECONDS);
        const fetched =
          tokenSource instanceof TokenSourceConfigurable
            ? tokenSource.fetch(options, force)
            : tokenSource.fetch();
        fetched.then(resolve, reject).finally(() => clearTimeout(timeout));
      }),
    [tokenSource, options],
  );
}

/**
 * Settles as `promise` does, or rejects as soon as `signal` aborts — with the error `onAbort` returns
 * rather than a native `DOMException`, so a caller can surface an abort the same way as every other
 * failure. Generic on purpose: the caller supplies the error to throw.
 */
export function untilAborted<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  onAbort: () => Error,
): Promise<T> {
  if (!signal) {
    return promise;
  }
  // Once the abort wins, nothing else observes `promise`: mark its rejection handled up front, so a
  // later (or already-settled) rejection isn't reported as unhandled.
  promise.catch(() => {});
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(onAbort());
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Derive the project id (first DNS label) from a LiveKit server URL. */
export function projectIdFromServerUrl(serverUrl: string): string {
  try {
    // wss:// -> https://, ws:// -> http://
    const host = new URL(serverUrl.replace(/^ws/, 'http')).hostname;
    return host.split('.')[0] ?? '';
  } catch {
    return '';
  }
}

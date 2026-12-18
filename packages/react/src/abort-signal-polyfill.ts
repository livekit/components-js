/**
 * Implementation of `AbortSignal.any`: a signal that aborts when any of the given signals aborts,
 * propagating that signal's `reason`. Used instead of the native `AbortSignal.any` for broader browser
 * support.
 *
 * Copied from livekit-client (`src/utils/abort-signal-polyfill.ts`).
 */
export function abortSignalAny(signals: Array<AbortSignal>): AbortSignal {
  // Handle empty signals array
  if (signals.length === 0) {
    const controller = new AbortController();
    return controller.signal;
  }

  // Fast path for single signal
  if (signals.length === 1) {
    return signals[0];
  }

  // Check if any signal is already aborted
  for (const signal of signals) {
    if (signal.aborted) {
      return signal;
    }
  }

  // Create a new controller for the combined signal
  const controller = new AbortController();
  const unlisteners: Array<() => void> = Array(signals.length);

  // Function to clean up all event listeners
  const cleanup = () => {
    for (const unsubscribe of unlisteners) {
      unsubscribe();
    }
  };

  // Add event listeners to each signal
  for (let index = 0; index < signals.length; index += 1) {
    const signal = signals[index];
    const handler = () => {
      controller.abort(signal.reason);
      cleanup();
    };

    signal.addEventListener('abort', handler);
    unlisteners[index] = () => signal.removeEventListener('abort', handler);
  }

  return controller.signal;
}

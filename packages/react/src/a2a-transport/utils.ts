import { Mutex } from '@livekit/mutex';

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

/**
 * A readers–writer lock that lets writers go first. Any number of readers may hold it at once; a writer
 * holds it alone. Once a writer is waiting, readers that arrive after it queue behind it, so a steady
 * stream of readers can't starve a writer out.
 *
 * Built from one {@link Mutex}, the "gate": a writer holds the gate for as long as it holds the lock,
 * while a reader holds it only long enough to count itself in. Because the mutex serves waiters in
 * order, a reader arriving after a waiting writer queues behind it. A writer that gets the gate waits
 * for the readers already inside to leave before it proceeds.
 */
export class ReadWriteLock {
  private gate = new Mutex();
  private readers = 0;
  /** Set while a writer holding the gate waits for the readers inside to leave. */
  private onReadersDrained: (() => void) | null = null;

  /** Acquire a shared (read) hold. Resolves to the function that releases it; call it exactly once. */
  async lockRead(): Promise<() => void> {
    const unlockGate = await this.gate.lock();
    this.readers += 1;
    // Let the next reader straight in; only a writer keeps the gate.
    unlockGate();

    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.readers -= 1;
      if (this.readers === 0) {
        this.onReadersDrained?.();
      }
    };
  }

  /** Acquire the exclusive (write) hold. Resolves to the function that releases it. */
  async lockWrite(): Promise<() => void> {
    const unlockGate = await this.gate.lock();
    if (this.readers > 0) {
      await new Promise<void>((resolve) => {
        this.onReadersDrained = resolve;
      });
      this.onReadersDrained = null;
    }
    return unlockGate;
  }
}

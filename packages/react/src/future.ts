/**
 * A deferred promise: a `new Promise((resolve, reject) => {})` split into its parts, so the inner
 * promise can be awaited in one place (`await future.promise`) and settled from another
 * (`future.resolve(...)` / `future.reject(...)`). `isResolved` reports whether it has settled yet.
 *
 * Copied from livekit-client's `Future` (`src/room/utils.ts`).
 *
 * @internal
 */
export class Future<T> {
  promise: Promise<T>;

  resolve?: (arg: T) => void;

  reject?: (e?: unknown) => void;

  onFinally?: () => void;

  get isResolved(): boolean {
    return this._isResolved;
  }

  private _isResolved: boolean = false;

  constructor(
    futureBase?: (resolve: (arg: T) => void, reject: (e?: unknown) => void) => void,
    onFinally?: () => void,
  ) {
    this.onFinally = onFinally;
    this.promise = new Promise<T>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
      futureBase?.(resolve, reject);
    }).finally(() => {
      this._isResolved = true;
      this.onFinally?.();
    });
    // A deferred may be settled before (or without) anyone awaits `promise` — e.g. `reject(...)` for a
    // failed build that no caller is currently waiting on. Pre-handle it so that is not reported as an
    // unhandled rejection; callers that `await future.promise` still receive the error.
    this.promise.catch(() => {});
  }
}

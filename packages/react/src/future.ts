/**
 * An object that represents a serialized version of a `new Promise((resolve, reject) => {})`
 * constructor. Wait for a promise resolution with `await future.promise`, and explicitly settle the
 * inner promise with `future.resolve(...)` / `future.reject(...)`.
 *
 * Copied from livekit-client's `Future` (`src/room/utils.ts`).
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
    this.promise = new Promise<T>(async (resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
      if (futureBase) {
        await futureBase(resolve, reject);
      }
    }).finally(() => {
      this._isResolved = true;
      this.onFinally?.();
    });
  }
}

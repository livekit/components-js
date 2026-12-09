/**
 * Why a `useThreadMessages().send()` was rejected:
 * - `canceled`: the `signal` passed to `send` was aborted.
 * - `discarded`: the send was still queued when `discardQueuedSend` dropped it.
 * - `thread-switched`: the app moved to another thread before the send finished.
 * - `failed`: the send itself failed: the request or the reply's stream errored, or the agent
 *   reported that it couldn't complete the task. For an agent failure, `message` is the agent's
 *   explanation; `cause` holds the underlying error (or the agent's failure detail), if there is one.
 *
 * Every reason but `failed` is the app or the user stopping the send on purpose, so it usually isn't
 * an error to show.
 * @beta
 */
export type ThreadMessageSendErrorReason = 'canceled' | 'discarded' | 'thread-switched' | 'failed';

/**
 * The error a `useThreadMessages().send()` rejects with. Check `reason` to tell a send that was
 * stopped on purpose from one that failed.
 * @beta
 */
export class ThreadMessageSendError extends Error {
  readonly reason: ThreadMessageSendErrorReason;

  constructor(
    reason: ThreadMessageSendErrorReason,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ThreadMessageSendError';
    this.reason = reason;
  }
}

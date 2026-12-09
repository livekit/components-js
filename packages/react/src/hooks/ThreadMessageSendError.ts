/**
 * Why a `useThreadMessages().send()` was rejected:
 * - `canceled`: the `signal` passed to `send` was aborted.
 * - `discarded`: the send was still queued when `discardQueuedSend` dropped it.
 * - `thread-switched`: the app moved to another thread before the send finished.
 * - `failed`: the send itself failed: the request or the reply's stream errored, or the agent
 *   reported that it couldn't complete the task. `cause` holds the underlying error, if there is one;
 *   for an agent failure, `code` holds the agent's machine-readable reason when it sent one (e.g.
 *   `thread-not-found`), and the `message` is the agent's explanation.
 *
 * Every reason but `failed` is the app or the user stopping the send on purpose, so it usually isn't
 * an error to show.
 * @beta
 */
export type ThreadMessageSendErrorReason = 'canceled' | 'discarded' | 'thread-switched' | 'failed';

/**
 * The error a `useThreadMessages().send()` rejects with. Check `reason` to tell a send that was
 * stopped on purpose from one that failed. For a `failed` send, `code` is the agent's machine-readable
 * failure reason when it sent one.
 * @beta
 */
export class ThreadMessageSendError extends Error {
  readonly reason: ThreadMessageSendErrorReason;

  /** The agent's machine-readable failure reason (e.g. `thread-not-found`), when it sent one. Only ever
   * set for `reason: 'failed'`; usually absent, as the agent typically reports failures as text. */
  readonly code?: string;

  constructor(
    reason: ThreadMessageSendErrorReason,
    message: string,
    options?: { cause?: unknown; code?: string },
  ) {
    super(message, options);
    this.name = 'ThreadMessageSendError';
    this.reason = reason;
    this.code = options?.code;
  }
}

/**
 * Why a `useThreadMessages().send()` was rejected. A {@link ThreadMessageSendError}'s `reason`; its
 * `reasonName` is the matching key (e.g. `ThreadSwitched`), following livekit-client's reasoned-error
 * convention.
 * @beta
 */
export enum ThreadMessageSendErrorReason {
  /**
   * The `signal` passed to `send` was aborted. See `accepted` to tell a send stopped before anything
   * ran from one stopped mid-turn.
   */
  Canceled = 0,
  /** The send was still queued when `discardQueuedSend` dropped it. */
  Discarded = 1,
  /** The app moved to another thread before the send finished. */
  ThreadSwitched = 2,
  /**
   * The send itself failed: the request or the reply's stream errored, or the agent reported that it
   * couldn't complete the task. For an agent failure, `message` is the agent's explanation; `cause`
   * holds the underlying error (or the agent's failure detail), if there is one.
   */
  Failed = 3,
}

/**
 * The error a `useThreadMessages().send()` rejects with. Check `reason` to tell a send that was stopped
 * on purpose (`Canceled`, `Discarded`, `ThreadSwitched`) from one that failed (`Failed`); the first
 * three are the app or the user stopping the send deliberately, so they usually aren't errors to show.
 * @beta
 */
export class ThreadMessageSendError extends Error {
  readonly reason: ThreadMessageSendErrorReason;
  readonly reasonName: string;

  /**
   * Whether the agent had accepted the turn when the send was canceled. Only set for `Canceled` /
   * `ThreadSwitched`. `false` means it stopped before anything ran — the turn's optimistic messages
   * were rolled back, so nothing from it remains in `messages`. `true` means it stopped mid-turn — the
   * steps that finished before the stop are kept in `messages`. Undefined for other reasons.
   */
  readonly accepted?: boolean;

  constructor(
    reason: ThreadMessageSendErrorReason,
    message: string,
    options?: { cause?: unknown; accepted?: boolean },
  ) {
    super(message, options);
    this.name = 'ThreadMessageSendError';
    this.reason = reason;
    this.reasonName = ThreadMessageSendErrorReason[reason];
    this.accepted = options?.accepted;
  }
}

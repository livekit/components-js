import * as React from 'react';
import type TypedEventEmitter from 'typed-emitter';
import { log } from '@livekit/components-core';

import type { UseThreadReturn } from './useThread';
import { type ThreadTextAgentState } from './useThread';
import type { MessagesCallbacks } from './useThreadMessageStore';
import {
  ThreadSendQueueError,
  ThreadSendQueueErrorReason,
  type QueuedSend,
} from './useThreadSendQueue';
import type { ThreadMessage } from '../thread-client/thread-message';
import type { A2ATransport } from '../a2a-transport/A2ATransport';
import { abortSignalAny } from '../abort-signal-polyfill';
import type { ThreadHistoryRefreshOptions } from './useThreadHistoryManager';
import { useMaybeThreadContext } from '../context/thread-context';
import { threadOperationLock } from './useThreadList';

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
 * Generic over `Reason` so a caller that knows the reason can narrow it (optional — defaults to the full
 * union), following livekit-client's reasoned-error convention.
 * @beta
 */
export class ThreadMessageSendError<
  Reason extends ThreadMessageSendErrorReason = ThreadMessageSendErrorReason,
> extends Error {
  readonly reason: Reason;
  readonly reasonName: string;

  /**
   * Whether the agent had accepted the turn when the send was canceled. Only set for `Canceled` /
   * `ThreadSwitched`. `false` means it stopped before anything ran — the turn's optimistic messages
   * were rolled back, so nothing from it remains in `messages`. `true` means it stopped mid-turn — the
   * steps that finished before the stop are kept in `messages`. Undefined for other reasons.
   */
  readonly accepted?: boolean;

  constructor(reason: Reason, message: string, options?: { cause?: unknown; accepted?: boolean }) {
    super(message, options);
    this.name = 'ThreadMessageSendError';
    this.reason = reason;
    this.reasonName = ThreadMessageSendErrorReason[reason];
    this.accepted = options?.accepted;
  }

  /**
   * The caller's `signal` aborted. The abort reason is the `cause`, and also the message when it is a
   * string or an `Error`.
   */
  static canceled(abortReason: unknown, accepted?: boolean) {
    let message;
    if (typeof abortReason === 'string') {
      message = abortReason;
    } else if (abortReason instanceof Error) {
      message = abortReason.message;
    } else {
      message = 'The message was canceled.';
    }
    return new ThreadMessageSendError(ThreadMessageSendErrorReason.Canceled, message, {
      cause: abortReason,
      accepted,
    });
  }

  static discarded(cause?: unknown) {
    return new ThreadMessageSendError(
      ThreadMessageSendErrorReason.Discarded,
      'The queued message was discarded before it was sent.',
      // A queued entry never started sending, so nothing from it ran.
      { cause, accepted: false },
    );
  }

  static threadSwitched(cause: unknown, accepted?: boolean) {
    return new ThreadMessageSendError(
      ThreadMessageSendErrorReason.ThreadSwitched,
      'The thread was switched.',
      { cause, accepted },
    );
  }

  static failed(message: string, cause?: unknown) {
    return new ThreadMessageSendError(ThreadMessageSendErrorReason.Failed, message, { cause });
  }

  /**
   * Re-raise a queued-send rejection as the public send error. A {@link ThreadSendQueueError} (the
   * queue dropping an entry before it ever sent) becomes a `ThreadMessageSendError` with the queue
   * error kept as `cause`; an error that is already a `ThreadMessageSendError` (a turn that failed
   * mid-send) passes through unchanged, so it is never double-wrapped.
   */
  static from(err: unknown): ThreadMessageSendError {
    if (err instanceof ThreadMessageSendError) {
      return err;
    }
    if (err instanceof ThreadSendQueueError) {
      // A queued entry never started sending, so nothing from it ran (`accepted: false`).
      switch (err.reason) {
        case ThreadSendQueueErrorReason.Discarded:
          return ThreadMessageSendError.discarded(err);
        case ThreadSendQueueErrorReason.Cleared:
          return ThreadMessageSendError.threadSwitched(err, false);
        case ThreadSendQueueErrorReason.Aborted:
        default:
          return ThreadMessageSendError.canceled(err, false);
      }
    }
    return ThreadMessageSendError.failed(`Failed to send message: ${err}`, err);
  }
}

type UseThreadMessagesCommon = {
  /**
   * The thread's transcript, oldest first: loaded history plus everything sent and received live. Every
   * kind is included (text, transcripts, tool calls, handoffs, config updates, and system/developer
   * messages); filter on `type` / `origin` to show a subset.
   */
  messages: Array<ThreadMessage>;

  /**
   * Is a send in progress? True from the first send until the whole send queue has drained. This is a
   * non-blocking indicator (e.g. to show a spinner) — it does NOT gate sending: calling `send` while it
   * is true queues the message (see `queuedSends`) rather than refusing it.
   */
  isSending: boolean;

  /**
   * Send a message. If no send is in progress it is sent immediately; if one is (`isSending`), it is
   * queued (appended to `queuedSends`) and sent in turn. Either way the returned promise resolves with
   * the user message once its turn completes. Queued messages are sent one fully-completed turn at a
   * time, in order.
   *
   * It rejects with a {@link ThreadMessageSendError}: its `reason` says whether the send was stopped
   * on purpose (`signal` aborted, discarded while queued, or the thread was switched) or failed.
   */
  send: (message: string, options?: { signal?: AbortSignal }) => Promise<ThreadMessage>;

  /**
   * Messages waiting to be sent behind an in-flight send, oldest first. An entry leaves this list the
   * moment it starts sending (its user message then appears in `messages`), so the list only ever holds
   * not-yet-sent messages. Render it (e.g. above the composer) to show pending sends.
   */
  queuedSends: Array<QueuedSend>;

  /**
   * Drop a still-queued send by its entry id (`queuedSends[i].id`), rejecting its `send` promise. No-op
   * if the entry has already started sending. Wire it to a per-item "x" control.
   */
  discardQueuedSend: (id: string) => void;

  /**
   * Load the next older page of history and insert it ahead of `messages`. Does nothing unless `status` is
   * `ready` or `error` and `hasOlder` is true; after a failed `loadOlder`, calling it again retries.
   */
  loadOlder: () => Promise<void>;

  /**
   * Re-fetch history from the server and replace `messages` with it. `mode: 'loaded'` (the default)
   * re-fetches as many pages as are loaded; `mode: 'latest'` resets to just the latest page. `messages`
   * stays as-is until the refresh completes, and is untouched if it fails.
   */
  refresh: (options?: ThreadHistoryRefreshOptions) => Promise<void>;

  internal: {
    emitter: TypedEventEmitter<MessagesCallbacks>;
  };
};

/** History fetching is turned off (the thread's `history.pageSize` is 0). */
type UseThreadMessagesDisabled = UseThreadMessagesCommon & {
  status: 'disabled';
  hasOlder: false;
  error: null;
};

/**
 * No history has been fetched: the thread has no id yet (it is created by the first send), or its
 * first page is about to be requested.
 */
type UseThreadMessagesIdle = UseThreadMessagesCommon & {
  status: 'idle';
  hasOlder: false;
  error: null;
};

/** The latest page of history is being fetched; `messages` holds only what arrived live so far. */
type UseThreadMessagesLoading = UseThreadMessagesCommon & {
  status: 'loading';
  hasOlder: false;
  error: null;
};

/** History is loaded. `hasOlder` says whether `loadOlder` can page further back. */
type UseThreadMessagesReady = UseThreadMessagesCommon & {
  status: 'ready';
  hasOlder: boolean;
  error: null;
};

/** An older page of history is being fetched (after `loadOlder`). */
type UseThreadMessagesLoadingOlder = UseThreadMessagesCommon & {
  status: 'loading-older';
  hasOlder: true;
  error: null;
};

/** History is being re-fetched (after `refresh`); `messages` keeps showing the current transcript. */
type UseThreadMessagesRefreshing = UseThreadMessagesCommon & {
  status: 'refreshing';
  hasOlder: boolean;
  error: null;
};

/**
 * The last history request failed. `messages` keeps whatever had loaded; `hasOlder` is kept, so
 * `loadOlder` retries a failed older page and `refresh` retries a failed first page.
 */
type UseThreadMessagesError = UseThreadMessagesCommon & {
  status: 'error';
  hasOlder: boolean;
  error: Error;
};

/** @beta */
export type UseThreadMessagesReturn =
  | UseThreadMessagesDisabled
  | UseThreadMessagesIdle
  | UseThreadMessagesLoading
  | UseThreadMessagesReady
  | UseThreadMessagesLoadingOlder
  | UseThreadMessagesRefreshing
  | UseThreadMessagesError;

/** Was this error (or the signal) an abort/cancellation, rather than a genuine failure? */
function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  return err instanceof DOMException && err.name === 'AbortError';
}

/**
 * The error a canceled send rejects with. The thread's action signal aborts when the app switches
 * threads; otherwise the caller's own signal was aborted, and its reason becomes the message.
 */
function cancelErrorFor(
  callerSignal: AbortSignal | undefined,
  threadActionSignal: AbortSignal,
  accepted?: boolean,
): ThreadMessageSendError {
  if (threadActionSignal.aborted) {
    return ThreadMessageSendError.threadSwitched(threadActionSignal.reason, accepted);
  }
  return ThreadMessageSendError.canceled(callerSignal?.reason, accepted);
}

/**
 * A thread's messages: chat messages sent and received over the thread's A2A transport (A2A/HTTP).
 * Chat is never sent over the data channel. All messages live in the thread's shared message store so
 * they persist for the life of the conversation.
 *
 * History is fetched lazily: the first `useThreadMessages` to mount for a thread loads its latest page
 * (`useThread` alone never fetches it). Older pages load on demand with `loadOlder`. The paging state
 * is shared by every `useThreadMessages` of the thread, configured by `useThread`'s `history` option.
 *
 * The thread is resolved from the argument, or from a Thread provider in context.
 * @beta
 */
export function useThreadMessages(thread?: UseThreadReturn): UseThreadMessagesReturn {
  const threadFromContext = useMaybeThreadContext();

  const resolvedThread: UseThreadReturn | undefined = thread ?? threadFromContext;
  if (!resolvedThread) {
    throw new Error(
      'useThreadMessages: no thread available. Render inside a Thread provider, or pass a thread explicitly.',
    );
  }

  // Destructure the stable store operations: the store object's identity changes whenever messages
  // change, so depending on it directly would re-run effects / re-create callbacks on every message.
  const {
    messages: storeMessages,
    upsertMessage,
    removeMessages,
    emitter,
  } = resolvedThread.internal.messageStore;
  // The shared send queue and pipeline (independent of the message store).
  const {
    queuedSends,
    enqueue,
    dequeue,
    discard: discardQueuedSend,
    isSending,
    claimQueue,
    releaseQueue,
  } = resolvedThread.internal.sendQueue;
  // The shared text-turn lifecycle (driven here), plus the task status and failure reason a turn sets.
  const {
    getTransport,
    setTextAgentState,
    setTextAgentTaskStatus,
    setTextAgentFailureReason,
    history,
    registerHistoryConsumer,
    unregisterHistoryConsumer,
    getThreadActionSignal,
  } = resolvedThread.internal;
  const { loadOlder, refresh } = history;

  // Opt the thread into its lazy history load: `useThread` owns the single load path (one effect keyed
  // on the thread id) and only runs it while at least one consumer is registered. Concurrent consumers
  // share that one request; this hook just adds and removes itself from the count.
  React.useEffect(() => {
    registerHistoryConsumer();
    return () => unregisterHistoryConsumer();
  }, [registerHistoryConsumer, unregisterHistoryConsumer]);

  // `isSending` (from the thread's store, so every consumer of the thread shares it) is true from the
  // first send until the whole queue has drained. It is a non-blocking indicator (show a spinner, etc.)
  // — it never gates sending: a send made while a send is in progress is queued, not refused.

  // Send one message as a turn: upsert the user message, POST it, and drive the shared text-agent state
  // from the response stream. The returned promise resolves with the user message once the turn fully
  // completes (including a paused input-required turn), and REJECTS with a ThreadMessageSendError if
  // the send fails — a POST error, a stream error, an A2A `failed` state — or is canceled (the `signal`
  // aborted, which also cancels the agent's task via TextTransport; `cancelError` builds that error).
  // Turns are fully serialized by `send`, so only one consumer runs at a time and they never race on
  // the single shared text-agent state.
  const runTurn = React.useCallback(
    async (
      message: string,
      signal: AbortSignal | undefined,
      cancelError: (accepted?: boolean) => ThreadMessageSendError,
    ): Promise<ThreadMessage> => {
      const userMessage: ThreadMessage = {
        type: 'text',
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        text: message,
        role: 'user',
        modality: 'text',
        status: 'complete',
      };
      upsertMessage(userMessage);

      // Every message this turn writes to the store, so a cancellation that happened before the agent
      // accepted the turn can roll it back and leave the transcript exactly as it was before the send.
      // Once the agent has accepted the turn (we saw a task state / a `tasks/cancel` was needed), the
      // agent has logged it in its own history, so we keep the message to stay consistent with that.
      const turnMessageIds = new Set<string>([userMessage.id]);
      let taskAccepted = false;

      // Starting a new turn clears any prior failure, so a text failure is not terminal.
      setTextAgentFailureReason(null);
      setTextAgentTaskStatus(null);

      // Hold the write side of the thread operation lock until the agent accepts the turn (the
      // stream's first frame, which names the thread a first send creates) or the send fails, so a
      // thread list refresh that starts meanwhile runs after it and sees the new thread (see
      // `threadOperationLock`).
      const unlock = await threadOperationLock.lockWrite();
      let holdsLock = true;
      const releaseLock = () => {
        if (holdsLock) {
          holdsLock = false;
          unlock();
        }
      };

      let stream: Awaited<ReturnType<A2ATransport['requestMessageStream']>>;
      try {
        const transport = await getTransport();
        stream = await transport.requestMessageStream(message, { signal });
      } catch (err) {
        releaseLock();
        setTextAgentState('idle');
        // A canceled POST is not an agent failure — don't surface a failure reason. The POST never
        // completed, so the agent never accepted the turn: roll the message back, then reject.
        if (isAbortError(err, signal)) {
          removeMessages([...turnMessageIds]);
          // The POST never completed, so the agent never accepted the turn.
          throw cancelError(taskAccepted);
        }
        const reason = `Failed to send message: ${err}`;
        setTextAgentFailureReason(reason);
        throw ThreadMessageSendError.failed(reason, err);
      }

      // Where the turn settles once the stream closes: `idle`, unless it paused awaiting input.
      let restingState: ThreadTextAgentState = 'idle';
      let failureReason: string | null = null;
      let failureCause: unknown = undefined;
      let canceled = false;
      try {
        for await (const item of stream) {
          releaseLock();
          if (item.kind === 'taskState') {
            // Any task state means the agent accepted the turn (SUBMITTED is the first, carrying the
            // task id) — so a cancel from here on leaves the message, matching the agent's own history.
            taskAccepted = true;
            switch (item.state) {
              case 'submitted':
                setTextAgentState('task-submitted');
                restingState = 'idle';
                break;
              case 'working':
                setTextAgentState('task-working');
                restingState = 'idle';
                break;
              case 'input-required':
                // The turn paused; the stream closes here and the state stays until the next send.
                setTextAgentState('task-input-required');
                restingState = 'task-input-required';
                break;
              case 'auth-required':
                // We don't surface a distinct agent state for auth-required (authorization is handled
                // out-of-band). Log it and leave the turn's state unchanged, so it settles like any
                // other non-paused turn rather than getting stuck in a state the app can't act on.
                log.warn(
                  'useThreadMessages: the agent reported an A2A auth-required task state, which is ' +
                    'not surfaced as an agent state. The turn will settle without pausing; handle ' +
                    'authorization out-of-band.',
                );
                break;
              case 'completed':
                setTextAgentState('idle');
                restingState = 'idle';
                break;
              case 'canceled':
                // The task was canceled (e.g. our own abort reached the agent); reject the turn.
                canceled = true;
                setTextAgentState('idle');
                restingState = 'idle';
                break;
              case 'failed': {
                // The agent reported it couldn't complete the turn. Surface its reason (the terminal
                // status message) instead of a generic message, so `send()` rejects with why it failed.
                const failure = item.failure;
                failureReason = failure?.message ?? 'The agent was unable to complete the request.';
                failureCause = failure;
                break;
              }
            }
            continue;
          }

          if (item.kind === 'taskStatus') {
            setTextAgentTaskStatus(item.text);
            continue;
          }

          // A streamed message is content; the task state (above) drives the agent state. Once the
          // agent answers, what it said it was doing no longer applies.
          setTextAgentTaskStatus(null);
          turnMessageIds.add(item.message.id);
          upsertMessage(item.message);
        }
      } catch (err) {
        if (isAbortError(err, signal)) {
          canceled = true;
        } else {
          failureReason = `The message stream failed: ${err}`;
          failureCause = err;
          log.warn('useThreadMessages: text message stream failed', err);
        }
      } finally {
        // The stream ended (or failed) without a frame.
        releaseLock();
        setTextAgentTaskStatus(null);
        if (failureReason) {
          setTextAgentFailureReason(failureReason);
          setTextAgentState('idle');
        } else {
          // Settle: keep a paused state (input-required); otherwise `idle` — which also recovers a
          // stream that ended without a terminal task state (e.g. dropped mid-`working`).
          setTextAgentState(restingState);
        }
      }

      if (canceled) {
        // Roll the turn back only if the agent never accepted it (no task state arrived, so no
        // `tasks/cancel` was needed). If it was accepted, the agent logged the turn in its own history,
        // so keep the message to stay consistent with that.
        if (!taskAccepted) {
          removeMessages([...turnMessageIds]);
        }
        throw cancelError(taskAccepted);
      }
      if (failureReason) {
        throw ThreadMessageSendError.failed(failureReason, failureCause);
      }
      return userMessage;
    },
    [
      getTransport,
      upsertMessage,
      removeMessages,
      setTextAgentState,
      setTextAgentTaskStatus,
      setTextAgentFailureReason,
    ],
  );

  const send = React.useCallback(
    async (message: string, options?: { signal?: AbortSignal }): Promise<ThreadMessage> => {
      // Tie this send to the thread's action signal (combined with the caller's own signal, if any), so
      // switching threads cancels it along with the old thread's other pending actions.
      const threadActionSignal = getThreadActionSignal();
      const signal = abortSignalAny(
        [options?.signal, threadActionSignal].filter((s): s is AbortSignal => Boolean(s)),
      );
      const cancelError = (accepted?: boolean) =>
        cancelErrorFor(options?.signal, threadActionSignal, accepted);

      // Take the thread's send pipeline. If a send is already in progress (from this or any other
      // consumer of the thread), queue this one rather than sending it in parallel: the returned promise
      // is the entry's future, which resolves with the sent message once the queue reaches it and its
      // turn completes, or rejects if the entry is discarded, canceled, or its send fails. Taking the
      // pipeline is synchronous, so a concurrent send() this tick queues instead of starting a second one.
      if (!claimQueue()) {
        // Queue the caller's own signal (not the thread-action-combined one): a caller-cancel while
        // queued rejects the entry, while a thread switch is handled by the queue's `clear`. The drain
        // recombines with the thread-action signal when the entry actually starts sending. The queue
        // rejects with its own `ThreadSendQueueError`, which we re-raise as a `ThreadMessageSendError`.
        return enqueue(message, options?.signal).internal.completionFuture.promise.catch((err) => {
          throw ThreadMessageSendError.from(err);
        });
      }

      // The first turn's completion (or failure/cancellation) is exactly what this call resolves to.
      const firstTurn = runTurn(message, signal, cancelError);

      // Drain the queue in the background, one fully-completed turn at a time, then release the pipeline.
      // It runs even if the first turn rejected, so queued messages are never stranded.
      void (async () => {
        try {
          await firstTurn.catch(() => {});
          let next: QueuedSend | undefined;
          while ((next = dequeue())) {
            const entry = next;
            // Rebuild the send signal and cancel-error for this entry now that it is starting: combine
            // the caller's signal with the thread's current action signal, so a thread switch mid-send
            // still cancels it (as `ThreadSwitched`, not a plain caller cancel).
            const callerSignal = entry.internal.signal;
            const entryThreadActionSignal = getThreadActionSignal();
            const entrySignal = abortSignalAny(
              [callerSignal, entryThreadActionSignal].filter((s): s is AbortSignal => Boolean(s)),
            );
            const entryCancelError = (accepted?: boolean) =>
              cancelErrorFor(callerSignal, entryThreadActionSignal, accepted);
            try {
              const userMessage = await runTurn(entry.message, entrySignal, entryCancelError);
              entry.internal.completionFuture.resolve?.(userMessage);
            } catch (err) {
              // This queued turn failed or was canceled; reject just it and keep draining the rest.
              entry.internal.completionFuture.reject?.(
                err instanceof Error ? err : new Error(String(err)),
              );
            }
          }
        } finally {
          releaseQueue();
        }
      })();

      return firstTurn;
    },
    [enqueue, dequeue, claimQueue, releaseQueue, runTurn, getThreadActionSignal],
  );

  return React.useMemo((): UseThreadMessagesReturn => {
    const common: UseThreadMessagesCommon = {
      messages: storeMessages,
      send,
      isSending,
      queuedSends,
      discardQueuedSend,
      loadOlder,
      refresh,
      internal: { emitter },
    };
    switch (history.status) {
      case 'disabled':
      case 'idle':
      case 'loading':
        return { ...common, status: history.status, hasOlder: false, error: null };
      case 'ready':
      case 'refreshing':
        return {
          ...common,
          status: history.status,
          hasOlder: history.olderCursor !== null,
          error: null,
        };
      case 'loading-older':
        return { ...common, status: 'loading-older', hasOlder: true, error: null };
      case 'error':
        return {
          ...common,
          status: 'error',
          hasOlder: history.olderCursor !== null,
          error: history.error,
        };
    }
  }, [
    storeMessages,
    send,
    isSending,
    queuedSends,
    discardQueuedSend,
    loadOlder,
    refresh,
    emitter,
    history.status,
    history.olderCursor,
    history.error,
  ]);
}

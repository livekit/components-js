import * as React from 'react';
import type TypedEventEmitter from 'typed-emitter';
import { ReceivedMessage, ReceivedChatMessage, log } from '@livekit/components-core';

import { UseThreadReturn, type ThreadTextAgentState } from './useThread';
import type { MessagesCallbacks, QueuedSend } from './useThreadMessageStore';
import type { ThreadHistoryRefreshOptions } from './useThreadHistory';
import { useMaybeSessionContext, useMaybeThreadContext } from '../context';

type UseThreadMessagesCommon = {
  /**
   * The thread's transcript, oldest first: loaded history plus everything sent and received live. Every
   * kind is included (text, transcripts, tool calls, handoffs, config updates, and system/developer
   * messages); filter on `type` / `origin` to show a subset.
   */
  messages: Array<ReceivedMessage>;

  /**
   * Is a send in progress? True from the first send until the whole send queue has drained. This is a
   * non-blocking indicator (e.g. to show a spinner) — it does NOT gate sending: calling `send` while it
   * is true queues the message (see `queuedSends`) rather than refusing it.
   */
  isSending: boolean;

  /**
   * Send a message. If no send is in progress it is sent immediately; if one is (`isSending`), it is
   * queued (appended to `queuedSends`) and sent in turn. Either way the returned promise resolves with
   * the user message once it is actually sent — or rejects if a queued entry is discarded or its send
   * fails. Queued messages are sent one fully-completed turn at a time, in order.
   */
  send: (message: string, options?: { signal?: AbortSignal }) => Promise<ReceivedChatMessage>;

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

/**
 * A thread's messages: chat messages sent and received over the thread's TextTransport (A2A/HTTP), plus
 * any voice transcriptions an attached call has written into the shared store. Chat is never sent over
 * the data channel. All messages live in the thread's shared message store so they persist for the life
 * of the conversation.
 *
 * History is fetched lazily: the first `useThreadMessages` to mount for a thread loads its latest page
 * (`useThread` alone never fetches it). Older pages load on demand with `loadOlder`. The paging state
 * is shared by every `useThreadMessages` of the thread, configured by `useThread`'s `history` option.
 *
 * The thread is resolved from the argument, or from a Thread or Session provider in context.
 * @beta
 */
export function useThreadMessages(thread?: UseThreadReturn): UseThreadMessagesReturn {
  const threadFromContext = useMaybeThreadContext();
  const sessionFromContext = useMaybeSessionContext();

  const resolvedThread: UseThreadReturn | undefined =
    thread ?? threadFromContext ?? sessionFromContext?.internal.thread;
  if (!resolvedThread) {
    throw new Error(
      'useThreadMessages: no thread available. Render inside a Thread or Session provider, or pass a thread explicitly.',
    );
  }

  const { textTransport } = resolvedThread;
  // Destructure the stable store operations: the store object's identity changes whenever messages
  // change, so depending on it directly would re-run effects / re-create callbacks on every message.
  const {
    messages: storeMessages,
    upsertMessage,
    emitter,
    queuedSends,
    enqueueSend,
    dequeueSend,
    discardQueuedSend,
  } = resolvedThread.internal.messageStore;
  // The shared text-mode response lifecycle, read by `useAgent` (idle → thinking → typing → idle), plus
  // the text-turn failure signal (folded into `useAgent().failureReasons`).
  const { setTextAgentState, setTextAgentFailureReason, history, registerHistorySubscriber } =
    resolvedThread.internal;
  const { loadOlder, refresh } = history;

  // Opt the thread into its lazy history load: `useThread` owns the single load path (one effect keyed
  // on the thread id) and only runs it once a consumer has registered. Concurrent consumers share that
  // one request; this hook just registers.
  React.useEffect(() => registerHistorySubscriber(), [registerHistorySubscriber]);

  // `isSending` is true from the first send until the whole queue has drained. It is a non-blocking
  // indicator (show a spinner, etc.) — it never gates sending: a send made while a send is in progress
  // is queued, not refused. `pipelineActiveRef` is the synchronous gate behind it (React state is stale
  // across same-tick send() calls), and `isSending` mirrors it for rendering.
  const [isSending, setIsSending] = React.useState(false);
  const pipelineActiveRef = React.useRef(false);

  // Send one message as a turn: upsert the user message, POST it, and drive the shared text-agent state
  // from the response stream. Resolves (with the user message) once the POST returns; its `turnComplete`
  // resolves once the response stream has fully drained. Throws if the POST itself fails.
  const runTurn = React.useCallback(
    async (
      message: string,
      signal?: AbortSignal,
    ): Promise<{ userMessage: ReceivedChatMessage; turnComplete: Promise<void> }> => {
      const userMessage: ReceivedChatMessage = {
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        message,
        origin: 'user',
        role: 'user',
      };
      upsertMessage(userMessage);

      // Starting a new turn clears any prior failure, so a text failure is not terminal.
      setTextAgentFailureReason(null);

      let stream: Awaited<ReturnType<typeof textTransport.requestMessageStream>>;
      try {
        stream = await textTransport.requestMessageStream(message, { signal });
      } catch (err) {
        setTextAgentState('idle');
        setTextAgentFailureReason(err instanceof Error ? err.message : 'Failed to send message.');
        throw err;
      }

      // Consume the stream to completion, driving the agent state from the task states as they arrive.
      // Turns are fully serialized by `send` below, so only one consumer runs at a time — they never
      // race on the single shared text-agent state. This promise never rejects (a stream failure becomes
      // a text failure reason), so the drain loop can `await` it safely.
      const turnComplete = (async () => {
        // Where the turn settles once the stream closes: `idle`, unless it paused awaiting input.
        let restingState: ThreadTextAgentState = 'idle';
        let failureReason: string | null = null;
        try {
          for await (const item of stream) {
            if (item.kind === 'taskState') {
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
                  // The turn paused; the stream will close here and the state stays until the next send.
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
                case 'canceled':
                  setTextAgentState('idle');
                  restingState = 'idle';
                  break;
                case 'failed':
                  failureReason = 'The agent was unable to complete the request.';
                  break;
              }
              continue;
            }

            // A streamed message is content; the task state (above) drives the agent state.
            upsertMessage(item.message);
          }
        } catch (err) {
          failureReason = err instanceof Error ? err.message : 'The message stream failed.';
          log.warn('useThreadMessages: text message stream failed', err);
        } finally {
          if (failureReason) {
            setTextAgentFailureReason(failureReason);
            setTextAgentState('idle');
          } else {
            // Settle: keep a paused state (input-required); otherwise `idle` — which also recovers a
            // stream that ended without a terminal task state (e.g. dropped mid-`working`).
            setTextAgentState(restingState);
          }
        }
      })();

      return { userMessage, turnComplete };
    },
    [textTransport, upsertMessage, setTextAgentState, setTextAgentFailureReason],
  );

  const send = React.useCallback(
    async (message: string, options?: { signal?: AbortSignal }): Promise<ReceivedChatMessage> => {
      // A send is already in progress → queue this one rather than sending it in parallel. The returned
      // promise is the entry's future: it resolves with the sent message once the queue reaches it, or
      // rejects if the entry is discarded (or its send fails).
      if (pipelineActiveRef.current) {
        return enqueueSend(message).internal.completionFuture.promise;
      }

      // Take ownership of the pipeline synchronously, so a concurrent send() this tick queues instead of
      // starting a second pipeline.
      pipelineActiveRef.current = true;
      setIsSending(true);

      // Run the first message immediately; its result is what this call returns to the caller.
      let firstError: unknown;
      let firstResult: ReceivedChatMessage | undefined;
      let firstTurnComplete: Promise<void> = Promise.resolve();
      try {
        const turn = await runTurn(message, options?.signal);
        firstResult = turn.userMessage;
        firstTurnComplete = turn.turnComplete;
      } catch (err) {
        firstError = err;
      }

      // Drain the queue in the background: one fully-completed turn at a time, then release the pipeline.
      // This runs even if the first POST failed, so queued messages are never stranded.
      void (async () => {
        try {
          await firstTurnComplete;
          let entry: QueuedSend | undefined;
          while ((entry = dequeueSend())) {
            try {
              const { userMessage, turnComplete } = await runTurn(entry.message);
              // Resolve once the queued message is actually sent (matching send()'s own resolution
              // point), then wait for its turn to finish before starting the next (full serialization).
              entry.internal.completionFuture.resolve?.(userMessage);
              await turnComplete;
            } catch (err) {
              // The POST for this queued entry failed; reject just this one and keep draining the rest.
              entry.internal.completionFuture.reject?.(err);
            }
          }
        } finally {
          pipelineActiveRef.current = false;
          setIsSending(false);
        }
      })();

      if (firstError) {
        throw firstError;
      }
      return firstResult!;
    },
    [enqueueSend, dequeueSend, runTurn],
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

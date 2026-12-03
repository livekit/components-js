'use client';

import {
  useAgent,
  BarVisualizer,
  RoomAudioRenderer,
  VoiceAssistantControlBar,
  ThreadProvider,
  RoomContext,
  useThread,
  useSession,
  useThreadMessages,
  useThreadList,
  SessionEvent,
  ThreadEvent,
  useEvents,
  UseThreadReturn,
  type UseThreadListReturn,
  type ThreadMessage,
} from '@livekit/components-react';
import type { NextPage } from 'next';
import { useMemo, useState, useEffect, useRef } from 'react';
import { MediaDeviceFailure, TokenSource } from 'livekit-client';
import styles from '../styles/VoiceAssistant.module.scss';

// The A2A interface base URL (everything up to, but not including, `/v1`). The callback receives
// the project id (the first DNS label of the token's server url), which lets the same code target a
// real staging/prod agent or the local mock.
//
// Defaults to the staging `frontdesk` example agent (agent `dentist`, endpoint `frontend`). To use
// the local mock instead, set NEXT_PUBLIC_LK_TEXT_BASE_URL=http://localhost:8787/fare-desk.
const A2A_AGENT = process.env.NEXT_PUBLIC_LK_A2A_AGENT ?? 'dentist';
const A2A_ENDPOINT = process.env.NEXT_PUBLIC_LK_A2A_ENDPOINT ?? 'frontend';
// The endpoint's `partition_key`: the frontdesk agent's text and voice entry points both use
// `frontend`. Its back office writes `backend` in the same thread, which history leaves out.
const A2A_PARTITION = process.env.NEXT_PUBLIC_LK_A2A_PARTITION ?? 'frontend';
const A2A_ENV = process.env.NEXT_PUBLIC_LK_A2A_ENV ?? 'staging';
const textModeBaseUrl = (projectId: string): string => {
  const override = process.env.NEXT_PUBLIC_LK_TEXT_BASE_URL;
  if (override) {
    return override; // e.g. the local mock: http://localhost:8787/fare-desk
  }
  return `https://${projectId}.${A2A_ENV}.livekit.cloud/agents/${A2A_AGENT}/default/${A2A_ENDPOINT}`;
};

// The voice half: agent state is derived from the call's room, so pass the call to useAgent directly.
function SimpleAgent({ thread }: { thread: UseThreadReturn }) {
  const agent = useAgent(thread);

  useEffect(() => {
    if (agent.state === 'failed') {
      alert(`Agent error: ${agent.failureReasons.join(', ')}`);
    }
  }, [agent.state, agent.failureReasons]);

  return (
    <BarVisualizer
      state={agent.state}
      barCount={7}
      track={agent.microphoneTrack}
      style={{ width: '75vw', height: '300px' }}
    />
  );
}

// How each kind of message renders. Text (including voice transcripts, `modality: 'voice'`) shows its
// text; the rest of the agent's chat context (tool calls, their output, handoffs, config updates, and
// approval requests) shows a compact summary. `message` is a `ThreadMessage`, discriminated on `type`.
function MessageBody({
  message,
  onRespond,
}: {
  message: ThreadMessage;
  onRespond?: (value: string, taskId: string) => void;
}) {
  switch (message.type) {
    case 'toolCall':
      return (
        <code style={{ fontSize: 12 }}>
          🔧 {message.name}({message.arguments})
        </code>
      );
    case 'toolOutput':
      return (
        <code style={{ fontSize: 12, color: message.isError ? '#ff7b72' : undefined }}>
          ↳ {message.name}: {message.output}
        </code>
      );
    case 'handoff':
      return (
        <span style={{ fontSize: 12, opacity: 0.8 }}>
          handoff: {message.fromAgentId ?? '(start)'} → {message.toAgentId}
        </span>
      );
    case 'configUpdate':
      return (
        <span style={{ fontSize: 12, opacity: 0.8 }}>
          config updated
          {message.toolsAdded.length > 0 ? ` +${message.toolsAdded.join(', +')}` : ''}
          {message.toolsRemoved.length > 0 ? ` -${message.toolsRemoved.join(', -')}` : ''}
          {message.instructions !== null ? ' (new instructions)' : ''}
        </span>
      );
    case 'approval':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>{message.summary}</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {message.choices.map((choice) => (
              <button
                key={choice.value}
                type="button"
                onClick={() => onRespond?.(choice.value, message.taskId)}
              >
                {choice.label}
              </button>
            ))}
          </div>
        </div>
      );
    case 'text':
    default:
      return <div>{message.text}</div>;
  }
}

// The text half: reads and sends messages on the thread resolved from ThreadProvider. The agent's
// text-mode state (idle → thinking → typing → idle) is driven by send() and surfaced via useAgent,
// which works here even though no call is connected.
//
// Mounting this is what loads the thread's history: the latest page first, older pages on demand.
function TextChat() {
  const chat = useThreadMessages();
  const { messages, send, isSending, queuedSends, discardQueuedSend, loadOlder, refresh } = chat;
  const [draft, setDraft] = useState('');
  const [showSystem, setShowSystem] = useState(false);
  // The abort controller for the most recent send, so the "Cancel" button can abort it (which cancels
  // the in-flight A2A task, or drops it if it is still queued).
  const sendControllerRef = useRef<AbortController | null>(null);

  // `system` and `developer` are the agent's instruction messages — hide both unless asked.
  const visibleMessages = showSystem
    ? messages
    : messages.filter((message) => message.role !== 'system' && message.role !== 'developer');

  const onSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) {
      return;
    }
    setDraft('');
    const controller = new AbortController();
    sendControllerRef.current = controller;
    send(text, { signal: controller.signal })
      .catch((err) => {
        // A cancel is expected, not an error — log it quietly.
        if (controller.signal.aborted) {
          console.log('send canceled:', err);
        } else {
          console.error('Failed to send text message:', err);
        }
      })
      .finally(() => {
        if (sendControllerRef.current === controller) {
          sendControllerRef.current = null;
        }
      });
  };

  const onCancel = () => sendControllerRef.current?.abort('canceled by user');

  const historyBusy =
    chat.status === 'loading' || chat.status === 'loading-older' || chat.status === 'refreshing';

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
        <span style={{ opacity: 0.7, flexGrow: 1 }}>
          History: {chat.status}
          {chat.status === 'error' ? ` (${chat.error.message})` : ''}
        </span>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <input
            type="checkbox"
            checked={showSystem}
            onChange={(e) => setShowSystem(e.target.checked)}
          />
          system messages
        </label>
        <button
          className="lk-button"
          disabled={historyBusy || chat.status === 'disabled'}
          onClick={() => refresh().catch((err) => console.error('Failed to refresh:', err))}
        >
          Refresh
        </button>
        <button
          className="lk-button"
          disabled={historyBusy || chat.status === 'disabled'}
          onClick={() =>
            refresh({ mode: 'latest' }).catch((err) => console.error('Failed to refresh:', err))
          }
        >
          Reset to latest
        </button>
      </div>

      <div
        style={{
          overflowY: 'auto',
          border: '1px solid rgba(255,255,255,0.2)',
          borderRadius: 8,
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          flexGrow: 1,
          flexShrink: 1,
        }}
      >
        {chat.hasOlder ? (
          <button
            className="lk-button"
            style={{ alignSelf: 'center' }}
            disabled={chat.status === 'loading-older'}
            onClick={() => loadOlder().catch((err) => console.error('Failed to load older:', err))}
          >
            {chat.status === 'loading-older' ? 'Loading older...' : 'Load older'}
          </button>
        ) : null}

        {chat.status === 'loading' ? (
          <span style={{ opacity: 0.6 }}>Loading history...</span>
        ) : visibleMessages.length === 0 ? (
          <span style={{ opacity: 0.6 }}>No messages yet. Say hello 👋</span>
        ) : (
          visibleMessages.map((message) => {
            const { role } = message;
            const isUser = role === 'user';
            const isInstruction = role === 'system' || role === 'developer';
            const isText = message.type === 'text';
            return (
              <div
                key={message.id}
                style={{
                  alignSelf: isUser ? 'flex-end' : 'flex-start',
                  background: isUser
                    ? '#1f6feb'
                    : isText
                      ? 'rgba(255,255,255,0.1)'
                      : 'rgba(255,255,255,0.04)',
                  borderRadius: 8,
                  padding: '6px 10px',
                  maxWidth: '80%',
                  opacity: isInstruction ? 0.7 : 1,
                }}
              >
                <div style={{ fontSize: 11, opacity: 0.7 }}>{role}</div>
                <MessageBody
                  message={message}
                  onRespond={(value, taskId) => {
                    send(value, { taskId }).catch((err) =>
                      console.error('Failed to send approval response:', err),
                    );
                  }}
                />
              </div>
            );
          })
        )}
      </div>

      {queuedSends.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
          <span style={{ opacity: 0.6 }}>Queued ({queuedSends.length}):</span>
          {queuedSends.map((q) => (
            <div
              key={q.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                alignSelf: 'flex-end',
                maxWidth: '80%',
                background: 'rgba(31,111,235,0.35)',
                border: '1px dashed rgba(255,255,255,0.4)',
                borderRadius: 8,
                padding: '4px 8px',
              }}
            >
              <span style={{ flex: 1 }}>{q.message}</span>
              <button
                type="button"
                aria-label="Discard queued message"
                onClick={() => discardQueuedSend(q.id)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'inherit',
                  cursor: 'pointer',
                  fontSize: 14,
                  lineHeight: 1,
                }}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <form onSubmit={onSubmit} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <input
          className="lk-form-control"
          style={{ flex: 1 }}
          value={draft}
          placeholder="Type a message (e.g. how much to SFO?)"
          onChange={(e) => setDraft(e.target.value)}
        />
        {/* Sending never blocks the composer now: a send made while one is in flight is queued, so the
            button stays enabled and `isSending` is only a non-blocking hint. The Cancel button aborts the
            most recent send's signal, which cancels its A2A task (or drops it if still queued). */}
        {isSending ? (
          <>
            <span style={{ fontSize: 12, opacity: 0.7 }}>Sending…</span>
            <button className="lk-button" type="button" onClick={onCancel}>
              Cancel
            </button>
          </>
        ) : null}
        <button className="lk-button" type="submit">
          Send
        </button>
      </form>
    </>
  );
}

// const tokenSource = TokenSource.endpoint(process.env.NEXT_PUBLIC_LK_TOKEN_ENDPOINT!);
const tokenSource = TokenSource.endpoint('/api/livekit/token');

// A separate, less-strict endpoint for useThreadList: it mints a list-only token (no room join, no
// agent dispatch) and so needs only a participant identity — no room name.
const threadListTokenSource = TokenSource.endpoint('/api/livekit/thread-list-token');

/** A scrollable sidebar of the user's threads. Clicking one resumes it (sets `threadId`). */
function ThreadListSidebar({
  threadList,
  currentThreadId,
  onSelect,
}: {
  threadList: UseThreadListReturn;
  currentThreadId: string;
  onSelect: (threadId: string) => void;
}) {
  return (
    <div style={{ width: 240, height: 864, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 14 }}>Threads</strong>
        <button
          className="lk-button"
          style={{ padding: '2px 8px' }}
          onClick={() => void threadList.refresh()}
        >
          Refresh
        </button>
      </div>
      {threadList.status === 'error' ? (
        <div style={{ fontSize: 12, color: 'crimson' }}>
          Failed to load threads: {threadList.error.message}
        </div>
      ) : null}
      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {threadList.threads.map((t) => (
          <button
            key={t.threadId}
            className="lk-button"
            onClick={() => onSelect(t.threadId)}
            title={t.threadId}
            style={{
              textAlign: 'left',
              fontSize: 12,
              padding: '6px 8px',
              opacity: t.threadId === currentThreadId ? 1 : 0.7,
              outline: t.threadId === currentThreadId ? '1px solid currentColor' : 'none',
            }}
          >
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {t.threadId}
            </div>
            {t.lastActive ? (
              <div style={{ fontSize: 10, opacity: 0.6 }}>
                {new Date(t.lastActive).toLocaleString()}
              </div>
            ) : null}
          </button>
        ))}
        {threadList.status === 'loading' ? (
          <div style={{ fontSize: 12, opacity: 0.6 }}>Loading…</div>
        ) : threadList.threads.length === 0 ? (
          <div style={{ fontSize: 12, opacity: 0.6 }}>No threads yet</div>
        ) : null}
      </div>
      {threadList.hasMore ? (
        <button
          className="lk-button"
          onClick={() => void threadList.loadMore()}
          disabled={threadList.status === 'loading-more'}
        >
          {threadList.status === 'loading-more' ? 'Loading…' : 'Load more'}
        </button>
      ) : null}
    </div>
  );
}

const AgentExample: NextPage = () => {
  const params = useMemo(
    () => (typeof window !== 'undefined' ? new URLSearchParams(location.search) : null),
    [],
  );
  const [roomName, setRoomName] = useState(() => params?.get('room') ?? 'test');

  useEffect(() => {
    if (!roomName) {
      setRoomName('test-room-' + Math.random().toFixed(5));
    }
  }, []);
  // A fixed demo identity (overridable with ?user=...) so it survives refreshes: threads are scoped by
  // identity, so a stable identity keeps the useThreadList sidebar showing the threads you created.
  const [userIdentity] = useState(() => params?.get('user') ?? 'test-user');

  const [threadId, setThreadId] = useState('');

  // History page size, e.g. ?historyPageSize=5 to try "Load older" on a short thread (0 turns history
  // off). Unset uses the default (100).
  const historyPageSize = params?.get('historyPageSize')
    ? Number(params.get('historyPageSize'))
    : undefined;

  // The durable conversation (text + history). Usable on its own for text-only.
  const thread = useThread(tokenSource, {
    threadId: threadId.length > 0 ? threadId : undefined,
    textBaseUrl: textModeBaseUrl,
    roomName,
    participantIdentity: userIdentity,
    agentName: 'dentist',
    history: { pageSize: historyPageSize, partition: A2A_PARTITION },
    // TEMPORARY: route the thread's A2A / Public API requests through a CORS proxy for browser testing
    // until those endpoints send CORS headers. Set NEXT_PUBLIC_LK_CORS_PROXY to e.g.
    // https://cors-anywhere.herokuapp.com/ (unlock the demo at /corsdemo first). Remove once CORS lands.
    corsProxy: process.env.NEXT_PUBLIC_LK_CORS_PROXY || undefined,
  });

  // The user's past threads, for the sidebar. Scope defaults to the token identity (`sub`), so it lists
  // this user's threads. Clicking one sets `threadId` above, which resumes that conversation.
  const threadList = useThreadList(threadListTokenSource, {
    participantIdentity: userIdentity,
    pageSize: 20,
    // TEMPORARY: same CORS proxy as useThread, until the Public API sends CORS headers. Remove then.
    corsProxy: process.env.NEXT_PUBLIC_LK_CORS_PROXY || undefined,
  });

  // When this thread creates a new conversation (its first message), drop it into the sidebar list
  // right away — no refresh needed.
  useEvents(thread, ThreadEvent.ThreadStarted, threadList.optimisticPrepend);

  // A voice session attached to the thread. Created up front; connected only while "started".
  const call = useSession(thread);

  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (started) {
      call.start().catch((err) => {
        console.error('Failed to start call:', err);
      });
    } else {
      call.end().catch((err) => {
        console.error('Failed to end call:', err);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, call.start, call.end]);

  const agent = useAgent(thread);

  useEffect(() => {
    if (call.connectionState === 'disconnected') {
      setStarted(false);
    }
  }, [call.connectionState]);

  useEvents(
    call,
    SessionEvent.MediaDevicesError,
    (error) => {
      const failure = MediaDeviceFailure.getFailure(error);
      console.error(failure);
      alert(
        'Error acquiring camera or microphone permissions. Please make sure you grant the necessary permissions in your browser and reload the tab',
      );
    },
    [],
  );

  return (
    <main data-lk-theme="default" className={styles.main}>
      <ThreadProvider thread={thread}>
        <div className={styles.room}>
          <div className={styles.inner}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: 480,
                height: 64,
              }}
            >
              <input
                type="text"
                value={threadId}
                onChange={(e) => setThreadId(e.target.value)}
                placeholder="Thread ID"
              />
              {started ? (
                <div>
                  <button className="lk-button" onClick={() => setStarted(false)}>
                    End call
                  </button>
                </div>
              ) : (
                <button className="lk-button" onClick={() => setStarted(true)}>
                  Start call
                </button>
              )}
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'center',
                gap: 16,
              }}
            >
              <ThreadListSidebar
                threadList={threadList}
                currentThreadId={threadId}
                onSelect={setThreadId}
              />
              <div
                style={{
                  width: 480,
                  height: 800,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ fontSize: 13, opacity: 0.7 }}>
                  Agent:{' '}
                  {['task-submitted', 'task-working', 'thinking', 'speaking', 'listening'].includes(
                    agent.state,
                  )
                    ? `${agent.state}…`
                    : agent.state}
                  , Reported thread id: {thread.threadId ?? 'N/A'}, Task status:{' '}
                  {agent.taskStatus ?? 'N/A'}
                </div>
                {started ? (
                  <RoomContext.Provider value={call.room}>
                    <SimpleAgent thread={thread} />
                    <VoiceAssistantControlBar />
                    <RoomAudioRenderer />
                  </RoomContext.Provider>
                ) : (
                  <TextChat />
                )}
              </div>
            </div>
          </div>
        </div>
      </ThreadProvider>
    </main>
  );
};

export default AgentExample;

import * as React from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { Room, TokenSource } from 'livekit-client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DEFAULT_AGENT_CONNECT_TIMEOUT_MILLISECONDS,
  useAgent,
  useAgentTimeoutIdStore,
} from './useAgent';
import { useSession } from './useSession';
import { useThread } from './useThread';
import { configurableSource } from './test-utils';
import { SessionProvider } from '../components/SessionProvider';

const TIMEOUT_MS = DEFAULT_AGENT_CONNECT_TIMEOUT_MILLISECONDS;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useAgentTimeoutIdStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('ending a session early clears its timeout so it cannot fail the next session', () => {
    const { result } = renderHook(() => useAgentTimeoutIdStore());

    // Like useAgent's effect, hold on to the callbacks from the first render rather than reading
    // the latest ones off result.current.
    const { startAgentTimeout, clearAgentTimeout } = result.current;

    // Start a session, end it after 5s, then start a new one at 6s.
    act(() => startAgentTimeout(TIMEOUT_MS));
    act(() => vi.advanceTimersByTime(5_000));
    act(() => clearAgentTimeout());
    act(() => vi.advanceTimersByTime(1_000));
    act(() => startAgentTimeout(TIMEOUT_MS));

    // When the first session's timer would have fired, nothing should have failed.
    act(() => vi.advanceTimersByTime(TIMEOUT_MS - 6_000 + 1));
    expect(result.current.agentTimeoutFailureReason).toBeNull();

    // The second session's own timer should fire 6s later.
    act(() => vi.advanceTimersByTime(6_000));
    expect(result.current.agentTimeoutFailureReason).toBe('Agent did not join the room.');
  });

  test('start and clear callbacks keep the same identity across renders', () => {
    const { result } = renderHook(() => useAgentTimeoutIdStore());
    const { startAgentTimeout, clearAgentTimeout } = result.current;

    act(() => result.current.startAgentTimeout(TIMEOUT_MS));

    expect(result.current.startAgentTimeout).toBe(startAgentTimeout);
    expect(result.current.clearAgentTimeout).toBe(clearAgentTimeout);
  });
});

describe('useAgent (call-less / text-mode thread)', () => {
  /** Render a fresh thread with `useAgent` on it, and wait for the thread to be ready. */
  async function renderThreadAgent() {
    const source = configurableSource();
    const rendered = renderHook(() => {
      const thread = useThread(source, {});
      const agent = useAgent(thread);
      return { thread, agent };
    });
    await waitFor(() => expect(rendered.result.current.thread.status).toBe('ready'));
    return rendered;
  }

  test('a thread with no active call settles to disconnected and is not connected', async () => {
    const { result } = await renderThreadAgent();

    expect(result.current.agent.state).toBe('disconnected');
    expect(result.current.agent.isConnected).toBe(false);
    expect(result.current.agent.isPending).toBe(false);
    expect(result.current.agent.failureReasons).toBeNull();
    // At rest, neither grouped text-turn selector is set.
    expect(result.current.agent.isResponding).toBe(false);
    expect(result.current.agent.isAwaitingInput).toBe(false);
  });

  test('reflects the thread text-agent lifecycle (task-submitted / task-working)', async () => {
    const { result } = await renderThreadAgent();

    act(() => result.current.thread.internal.setTextAgentState('task-submitted'));
    expect(result.current.agent.state).toBe('task-submitted');
    expect(result.current.agent.isConnected).toBe(false);
    expect(result.current.agent.isFinished).toBe(false);
    // Both task-submitted and task-working are "responding" (busy), not awaiting input.
    expect(result.current.agent.isResponding).toBe(true);
    expect(result.current.agent.isAwaitingInput).toBe(false);

    act(() => result.current.thread.internal.setTextAgentState('task-working'));
    expect(result.current.agent.state).toBe('task-working');
    expect(result.current.agent.isConnected).toBe(false);
    expect(result.current.agent.isResponding).toBe(true);
    expect(result.current.agent.isAwaitingInput).toBe(false);

    // A turn at rest is `disconnected`, like an idle session.
    act(() => result.current.thread.internal.setTextAgentState('idle'));
    expect(result.current.agent.state).toBe('disconnected');
    expect(result.current.agent.isResponding).toBe(false);
  });

  test('reflects a paused (task-input-required) text turn', async () => {
    const { result } = await renderThreadAgent();

    act(() => result.current.thread.internal.setTextAgentState('task-input-required'));
    expect(result.current.agent.state).toBe('task-input-required');
    expect(result.current.agent.isConnected).toBe(false);
    expect(result.current.agent.failureReasons).toBeNull();
    // A paused turn is awaiting input, not responding — the composer should be enabled.
    expect(result.current.agent.isAwaitingInput).toBe(true);
    expect(result.current.agent.isResponding).toBe(false);
  });

  test('a text failure reason surfaces as failed, and is non-terminal (clears)', async () => {
    const { result } = await renderThreadAgent();

    act(() => result.current.thread.internal.setTextAgentFailureReason('boom'));
    expect(result.current.agent.state).toBe('failed');
    expect(result.current.agent.failureReasons).toContain('boom');

    // A text failure is not terminal: clearing the reason returns to the text lifecycle.
    act(() => result.current.thread.internal.setTextAgentFailureReason(null));
    expect(result.current.agent.state).toBe('disconnected');
    expect(result.current.agent.failureReasons).toBeNull();
  });

  test('throws when no thread (and no session) is available', () => {
    expect(() => renderHook(() => useAgent())).toThrow(/No session provided/);
  });
});

describe('useAgent (session)', () => {
  /** A room that never connects, for a session that is never started. */
  function idleRoom() {
    const room = new Room();
    vi.spyOn(room, 'prepareConnection').mockResolvedValue(undefined);
    vi.spyOn(room, 'disconnect').mockResolvedValue(undefined);
    return room;
  }

  const tokenSource = TokenSource.literal({
    serverUrl: 'wss://example.invalid',
    participantToken: 'test-token',
  });

  test('a session that has not started is disconnected and finished, with no text-turn state', () => {
    const room = idleRoom();
    const { result } = renderHook(() => {
      const session = useSession(tokenSource, { room });
      return useAgent(session);
    });

    expect(result.current.state).toBe('disconnected');
    expect(result.current.isFinished).toBe(true);
    expect(result.current.failureReasons).toBeNull();
    expect(result.current.isResponding).toBe(false);
    expect(result.current.isAwaitingInput).toBe(false);
    expect(result.current.taskStatus).toBeUndefined();
  });

  test('resolves the session from a SessionProvider when none is passed', () => {
    const room = idleRoom();
    const { result: sessionResult } = renderHook(() => useSession(tokenSource, { room }));
    const session = sessionResult.current;

    const { result } = renderHook(() => useAgent(), {
      wrapper: ({ children }) => React.createElement(SessionProvider, { session }, children),
    });

    expect(result.current.state).toBe('disconnected');
  });
});

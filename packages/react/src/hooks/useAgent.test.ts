import { describe, test, expect } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

import { useThread } from './useThread';
import { useAgent } from './useAgent';
import { configurableSource } from './test-utils';

describe('useAgent (call-less / text-mode thread)', () => {
  test('a thread with no active call settles to idle and is not connected', async () => {
    const source = configurableSource();
    const { result } = renderHook(() => {
      const thread = useThread(source, {});
      const agent = useAgent(thread);
      return { thread, agent };
    });
    await waitFor(() => expect(result.current.thread.status).toBe('ready'));

    expect(result.current.agent.state).toBe('idle');
    expect(result.current.agent.isConnected).toBe(false);
    expect(result.current.agent.isPending).toBe(false);
    expect(result.current.agent.failureReasons).toBeNull();
    // At rest, neither grouped text-turn selector is set.
    expect(result.current.agent.isResponding).toBe(false);
    expect(result.current.agent.isAwaitingInput).toBe(false);
  });

  test('reflects the thread text-agent lifecycle (task-submitted / task-working)', async () => {
    const source = configurableSource();
    const { result } = renderHook(() => {
      const thread = useThread(source, {});
      const agent = useAgent(thread);
      return { thread, agent };
    });
    await waitFor(() => expect(result.current.thread.status).toBe('ready'));

    act(() => result.current.thread.internal.setTextAgentState('task-submitted'));
    expect(result.current.agent.state).toBe('task-submitted');
    expect(result.current.agent.isConnected).toBe(false);
    // Both task-submitted and task-working are "responding" (busy), not awaiting input.
    expect(result.current.agent.isResponding).toBe(true);
    expect(result.current.agent.isAwaitingInput).toBe(false);

    act(() => result.current.thread.internal.setTextAgentState('task-working'));
    expect(result.current.agent.state).toBe('task-working');
    expect(result.current.agent.isConnected).toBe(false);
    expect(result.current.agent.isResponding).toBe(true);
    expect(result.current.agent.isAwaitingInput).toBe(false);

    act(() => result.current.thread.internal.setTextAgentState('idle'));
    expect(result.current.agent.state).toBe('idle');
    expect(result.current.agent.isResponding).toBe(false);
  });

  test('reflects a paused (task-input-required) text turn', async () => {
    const source = configurableSource();
    const { result } = renderHook(() => {
      const thread = useThread(source, {});
      const agent = useAgent(thread);
      return { thread, agent };
    });
    await waitFor(() => expect(result.current.thread.status).toBe('ready'));

    act(() => result.current.thread.internal.setTextAgentState('task-input-required'));
    expect(result.current.agent.state).toBe('task-input-required');
    expect(result.current.agent.isConnected).toBe(false);
    expect(result.current.agent.failureReasons).toBeNull();
    // A paused turn is awaiting input, not responding — the composer should be enabled.
    expect(result.current.agent.isAwaitingInput).toBe(true);
    expect(result.current.agent.isResponding).toBe(false);
  });

  test('a text failure reason surfaces as failed, and is non-terminal (clears)', async () => {
    const source = configurableSource();
    const { result } = renderHook(() => {
      const thread = useThread(source, {});
      const agent = useAgent(thread);
      return { thread, agent };
    });
    await waitFor(() => expect(result.current.thread.status).toBe('ready'));

    act(() => result.current.thread.internal.setTextAgentFailureReason('boom'));
    expect(result.current.agent.state).toBe('failed');
    expect(result.current.agent.failureReasons).toContain('boom');

    // A text failure is not terminal: clearing the reason returns to the text lifecycle.
    act(() => result.current.thread.internal.setTextAgentFailureReason(null));
    expect(result.current.agent.state).toBe('idle');
    expect(result.current.agent.failureReasons).toBeNull();
  });

  test('throws when no thread (and no session) is available', () => {
    expect(() => renderHook(() => useAgent())).toThrow(/No thread/);
  });
});

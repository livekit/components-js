import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ConnectionState, ParticipantKind } from 'livekit-client';
import { useAgentError } from '@/hooks/agents-ui/use-agent-error';

const agent = { kind: ParticipantKind.AGENT, attributes: {} };
const avatar = { kind: ParticipantKind.AGENT, attributes: { 'lk.publish_on_behalf': 'agent' } };

let connectionState: ConnectionState;
let agentState: string;
let participants: unknown[];

vi.mock('@livekit/components-react', () => ({
  useSessionContext: () => ({
    room: {},
    connectionState,
    isConnected: connectionState !== ConnectionState.Disconnected,
  }),
  useAgent: () => ({ state: agentState }),
  useRemoteParticipants: () => participants,
}));

describe('useAgentError', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    connectionState = ConnectionState.Connected;
    agentState = 'connecting';
    participants = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Joins, then leaves. `useAgent` fails right away. */
  const joinAndLeave = () => {
    participants = [agent];
    agentState = 'listening';
    const hook = renderHook(() => useAgentError());
    expect(hook.result.current).toBeUndefined();
    participants = [];
    agentState = 'failed';
    hook.rerender();
    return hook;
  };

  it('says when the agent never joins', () => {
    const { result, rerender } = renderHook(() => useAgentError());
    expect(result.current).toBeUndefined();

    agentState = 'failed';
    rerender();
    expect(result.current).toBe('no-answer');
  });

  it('says when the agent joins but never gets ready', () => {
    participants = [agent];
    agentState = 'failed';
    const { result } = renderHook(() => useAgentError());
    expect(result.current).toBe('no-answer');
  });

  it('says when the agent leaves, after a moment', () => {
    const { result } = joinAndLeave();
    expect(result.current).toBeUndefined();

    act(() => vi.advanceTimersByTime(2000));
    expect(result.current).toBe('left');
  });

  it('counts the agent as gone while its avatar is still there', () => {
    const { result, rerender } = joinAndLeave();
    participants = [avatar];
    rerender();
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current).toBe('left');
  });

  it('says nothing when the agent hangs up', () => {
    const { result, rerender } = joinAndLeave();
    act(() => vi.advanceTimersByTime(500));
    connectionState = ConnectionState.Disconnected;
    agentState = 'disconnected';
    rerender();
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current).toBeUndefined();
  });

  it('says nothing when another agent takes over', () => {
    const { result, rerender } = joinAndLeave();
    act(() => vi.advanceTimersByTime(500));
    // `useAgent` stays failed
    participants = [agent];
    rerender();
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current).toBeUndefined();
  });

  it('waits for the connection to come back', () => {
    const { result, rerender } = joinAndLeave();
    connectionState = ConnectionState.Reconnecting;
    rerender();
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current).toBeUndefined();

    connectionState = ConnectionState.Connected;
    rerender();
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current).toBe('left');
  });
});

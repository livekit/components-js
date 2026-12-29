import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { type AgentState } from '@livekit/components-react';
import { useAgentVisualizerState } from '@/hooks/agents-ui/use-agent-visualizer-state';

describe('useAgentVisualizerState', () => {
  it.each([
    ['task-submitted', 'thinking'],
    ['task-working', 'thinking'],
    ['task-input-required', 'idle'],
    ['pre-connect-buffering', 'listening'],
    ['speaking', 'speaking'],
    ['idle', 'idle'],
    ['failed', 'failed'],
  ])('shows %s as %s', (state, expected) => {
    const { result } = renderHook(() => useAgentVisualizerState(state as AgentState));
    expect(result.current).toBe(expected);
  });
});

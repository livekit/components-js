import { type AgentState } from '@livekit/components-react';

/**
 * Maps an agent state to the one whose animation a visualizer shows for it. States without an
 * animation of their own, such as a thread's text turns (`task-*`), use the closest one.
 */
export function useAgentVisualizerState(state: AgentState): AgentState {
  // Compared as a string, since only SDK versions with threads have the `task-*` states
  const name: string = state;
  switch (name) {
    case 'task-submitted':
    case 'task-working':
      return 'thinking';
    case 'task-input-required':
      return 'idle';
    // The microphone is already recording for the agent
    case 'pre-connect-buffering':
      return 'listening';
    default:
      return state;
  }
}

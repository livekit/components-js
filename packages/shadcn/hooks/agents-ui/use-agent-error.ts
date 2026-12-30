import { useEffect, useState } from 'react';
import { ConnectionState, ParticipantKind } from 'livekit-client';
import { useAgent, useRemoteParticipants, useSessionContext } from '@livekit/components-react';

/**
 * How long the agent must be gone before it counts as having left. An agent that ends the call
 * leaves just before the call does, and one agent can hand over to another.
 */
const LEFT_DELAY_MS = 2000;

/** `no-answer`: the agent never joined, or never got ready. `left`: it left during the call. */
export type AgentError = 'no-answer' | 'left';

/** What went wrong with the agent during a call, if anything. `AgentControlBar` uses it. */
export function useAgentError(): AgentError | undefined {
  const { room, isConnected, connectionState } = useSessionContext();
  const { state } = useAgent();
  const participants = useRemoteParticipants({ room, updateOnlyOn: [] });
  const isPresent = participants.some(
    // An avatar joins as a second agent that publishes for the first
    ({ kind, attributes }) =>
      kind === ParticipantKind.AGENT && !('lk.publish_on_behalf' in attributes),
  );
  const [stage, setStage] = useState<'waiting' | 'joined' | 'gone' | 'left' | 'rejoined'>(
    'waiting',
  );

  useEffect(() => {
    if (!isConnected) {
      setStage('waiting');
      return;
    }
    if (isPresent) {
      setStage((stage) => (stage === 'waiting' || stage === 'joined' ? 'joined' : 'rejoined'));
      return;
    }
    setStage((stage) => (stage === 'waiting' || stage === 'left' ? stage : 'gone'));
    // Reconnecting can remove everyone for a moment
    if (connectionState !== ConnectionState.Connected) return;
    const timer = setTimeout(
      () => setStage((stage) => (stage === 'gone' ? 'left' : stage)),
      LEFT_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [isConnected, connectionState, isPresent]);

  if (!isConnected) return undefined;
  if (stage === 'left' && !isPresent) return 'left';
  // `useAgent` also fails when the agent leaves, and stays failed if another joins
  const hasNeverLeft = stage === 'waiting' || (stage === 'joined' && isPresent);
  return state === 'failed' && hasNeverLeft ? 'no-answer' : undefined;
}

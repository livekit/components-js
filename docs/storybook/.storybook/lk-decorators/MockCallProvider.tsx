import * as React from 'react';
import { Decorator } from '@storybook/react-vite';
import { SessionProvider, type UseSessionReturn, useSession } from '@livekit/components-react';
import {
  ConnectionState,
  ParticipantKind,
  RemoteParticipant,
  RoomEvent,
  TokenSource,
} from 'livekit-client';

/** What goes wrong two seconds into the call. Set it with `parameters: { mockCall }`. */
export type MockCallProblem = 'no-answer' | 'agent-leaves' | 'call-drops';

const PROBLEM_DELAY_MS = 2000;

/** A session that pretends to connect, so a call starts and ends without a server or an agent. */
export const MockCallProvider: Decorator = (Story, { parameters }) => {
  const problem = parameters.mockCall as MockCallProblem | undefined;
  const session = useSession(
    React.useMemo(() => TokenSource.literal({ serverUrl: '', participantToken: '' }), []),
  );
  const [connectionState, setConnectionState] = React.useState(ConnectionState.Disconnected);
  const [hasNoAnswer, setHasNoAnswer] = React.useState(false);
  const { room } = session;

  React.useEffect(() => {
    if (!problem || connectionState !== ConnectionState.Connected) return;
    const agent = new RemoteParticipant(
      room.engine.client,
      'PA_agent',
      'agent',
      'Agent',
      undefined,
      undefined,
      undefined,
      ParticipantKind.AGENT,
    );
    room.emit(RoomEvent.Connected);
    if (problem !== 'no-answer') {
      room.remoteParticipants.set(agent.identity, agent);
      room.emit(RoomEvent.ParticipantConnected, agent);
    }
    const removeAgent = () => {
      if (room.remoteParticipants.delete(agent.identity)) {
        room.emit(RoomEvent.ParticipantDisconnected, agent);
      }
    };
    const timer = setTimeout(() => {
      if (problem === 'no-answer') setHasNoAnswer(true);
      if (problem === 'agent-leaves') removeAgent();
      if (problem === 'call-drops') {
        room.emit(RoomEvent.Disconnected);
        setConnectionState(ConnectionState.Disconnected);
      }
    }, PROBLEM_DELAY_MS);
    return () => {
      clearTimeout(timer);
      removeAgent();
      setHasNoAnswer(false);
    };
  }, [problem, connectionState, room]);

  const mockSession = {
    ...session,
    internal: {
      ...session.internal,
      agentTimeoutFailureReason: hasNoAnswer ? 'Agent did not join the room.' : null,
    },
    connectionState,
    isConnected: connectionState === ConnectionState.Connected,
    start: async () => {
      setConnectionState(ConnectionState.Connecting);
      await new Promise((resolve) => setTimeout(resolve, 800));
      setConnectionState(ConnectionState.Connected);
    },
    end: async () => setConnectionState(ConnectionState.Disconnected),
  } as UseSessionReturn;

  return (
    <SessionProvider session={mockSession}>
      <Story />
    </SessionProvider>
  );
};

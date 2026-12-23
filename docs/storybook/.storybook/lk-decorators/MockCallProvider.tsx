import * as React from 'react';
import { Decorator } from '@storybook/react-vite';
import { SessionProvider, type UseSessionReturn, useSession } from '@livekit/components-react';
import { ConnectionState, TokenSource } from 'livekit-client';

/** A session that pretends to connect, so a call starts and ends without a server or an agent. */
export const MockCallProvider: Decorator = (Story) => {
  const session = useSession(
    React.useMemo(() => TokenSource.literal({ serverUrl: '', participantToken: '' }), []),
  );
  const [connectionState, setConnectionState] = React.useState(ConnectionState.Disconnected);
  const mockSession = {
    ...session,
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

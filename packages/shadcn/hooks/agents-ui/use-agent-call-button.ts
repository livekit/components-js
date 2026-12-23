import { useEffect, useRef, useState } from 'react';
import { ConnectionState, Track } from 'livekit-client';
import { type SessionConnectOptions, useSessionContext } from '@livekit/components-react';

const DEVICE_ERROR_NAMES = [
  'NotAllowedError',
  'NotFoundError',
  'NotReadableError',
  'OverconstrainedError',
];

/** Whether the microphone, rather than the connection, is why a call couldn't start. */
function isDeviceError(error: unknown): error is Error {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    DEVICE_ERROR_NAMES.includes(String(error.name))
  );
}

/** What a call starts with. Pass it to the session's `start`. */
export type StartCallOptions = Pick<SessionConnectOptions, 'tracks'>;

export interface UseAgentCallButtonProps {
  /** Starts the call instead of the session's `start`. */
  onStartCall?: (options: StartCallOptions) => void | Promise<void>;
  /** The devices to start the call with. Defaults to the session's own, the microphone. */
  tracks?: StartCallOptions['tracks'];
  /** Called when a call can't start, unless the microphone is why. */
  onCallError?: (error: unknown) => void;
  /** Called when the microphone can't start with the call. */
  onDeviceError?: (error: { source: Track.Source; error: Error }) => void;
  /** Whether the call is on. Defaults to whether the session is connected. */
  isConnected?: boolean;
}

export interface UseAgentCallButtonReturn {
  startCall: () => void;
  /** Whether the call is on. */
  isInCall: boolean;
  /** Whether the call is starting. */
  isConnecting: boolean;
  /** Why the call couldn't start. Cleared by the next `startCall`. */
  callError?: unknown;
  /** Why the microphone couldn't start with the call. The call can still go on without it. */
  microphoneError?: Error;
}

/** The logic of a button that starts a call. `AgentCallButton` uses it. */
export function useAgentCallButton({
  onStartCall,
  tracks,
  onCallError,
  onDeviceError,
  isConnected,
}: UseAgentCallButtonProps = {}): UseAgentCallButtonReturn {
  const session = useSessionContext();
  const isInCall = isConnected ?? session.isConnected;
  const [starting, setStarting] = useState(false);
  const [callError, setCallError] = useState<unknown>();
  const [microphoneError, setMicrophoneError] = useState<Error>();
  const startRef = useRef<AbortController>(undefined);

  useEffect(() => {
    if (!isInCall) return;
    // The session's `start` also waits for the agent, which may never join, so don't wait for it
    setStarting(false);
    return () => {
      // The call ended, so stop a `start` that's still waiting for the agent
      startRef.current?.abort();
      startRef.current = undefined;
      setMicrophoneError(undefined);
    };
  }, [isInCall]);

  const start = async () => {
    startRef.current?.abort();
    const controller = new AbortController();
    startRef.current = controller;
    setCallError(undefined);
    setMicrophoneError(undefined);
    setStarting(true);
    try {
      await (onStartCall
        ? onStartCall({ tracks })
        : session.start({ signal: controller.signal, tracks }));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isDeviceError(error)) {
        setMicrophoneError(error);
        onDeviceError?.({ source: Track.Source.Microphone, error });
      } else {
        setCallError(error);
        onCallError?.(error);
      }
    } finally {
      if (startRef.current === controller) setStarting(false);
    }
  };

  return {
    startCall: () => void start(),
    isInCall,
    isConnecting: !isInCall && (starting || session.connectionState === ConnectionState.Connecting),
    callError,
    microphoneError,
  };
}

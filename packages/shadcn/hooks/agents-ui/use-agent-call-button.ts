import { useEffect, useRef, useState } from 'react';
import { ConnectionState, DisconnectReason, RoomEvent, Track } from 'livekit-client';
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

/** Why a call ends when someone meant it to, such as when the agent hangs up. */
const INTENDED_DISCONNECT_REASONS: (DisconnectReason | undefined)[] = [
  DisconnectReason.CLIENT_INITIATED,
  DisconnectReason.DUPLICATE_IDENTITY,
  DisconnectReason.PARTICIPANT_REMOVED,
  DisconnectReason.ROOM_DELETED,
  DisconnectReason.ROOM_CLOSED,
];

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
  /** Whether the last call ended unexpectedly, such as a lost connection. Cleared by the next one. */
  isDropped: boolean;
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
  const [isDropped, setIsDropped] = useState(false);
  const startRef = useRef<AbortController>(undefined);

  const { room } = session;
  useEffect(() => {
    // A call that never connected is a `callError` instead
    let wasConnected =
      room.state !== ConnectionState.Disconnected && room.state !== ConnectionState.Connecting;
    const handleConnected = () => {
      wasConnected = true;
      setIsDropped(false);
    };
    const handleDisconnected = (reason?: DisconnectReason) => {
      setIsDropped(wasConnected && !INTENDED_DISCONNECT_REASONS.includes(reason));
      wasConnected = false;
    };
    room.on(RoomEvent.Connected, handleConnected);
    room.on(RoomEvent.Disconnected, handleDisconnected);
    return () => {
      room.off(RoomEvent.Connected, handleConnected);
      room.off(RoomEvent.Disconnected, handleDisconnected);
    };
  }, [room]);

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
    setIsDropped(false);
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
    isDropped,
    microphoneError,
  };
}

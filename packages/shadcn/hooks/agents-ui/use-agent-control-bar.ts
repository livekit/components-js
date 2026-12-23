import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectionState, Track } from 'livekit-client';
import {
  type SessionConnectOptions,
  type TrackReference,
  useTrackToggle,
  usePersistentUserChoices,
  useLocalParticipantPermissions,
  useSessionContext,
} from '@livekit/components-react';

const trackSourceToProtocol = (source: Track.Source) => {
  // NOTE: this mapping avoids importing the protocol package as that leads to a significant bundle size increase
  switch (source) {
    case Track.Source.Camera:
      return 1;
    case Track.Source.Microphone:
      return 2;
    case Track.Source.ScreenShare:
      return 3;
    default:
      return 0;
  }
};

export interface PublishPermissions {
  camera: boolean;
  microphone: boolean;
  screenShare: boolean;
  data: boolean;
}

export function usePublishPermissions(): PublishPermissions {
  const localPermissions = useLocalParticipantPermissions();

  const canPublishSource = (source: Track.Source) => {
    return (
      !!localPermissions?.canPublish &&
      (localPermissions.canPublishSources.length === 0 ||
        localPermissions.canPublishSources.includes(trackSourceToProtocol(source)))
    );
  };

  return {
    camera: canPublishSource(Track.Source.Camera),
    microphone: canPublishSource(Track.Source.Microphone),
    screenShare: canPublishSource(Track.Source.ScreenShare),
    data: localPermissions?.canPublishData ?? false,
  };
}

export interface UseInputControlsProps {
  saveUserChoices?: boolean;
  onDisconnect?: () => void;
  onDeviceError?: (error: { source: Track.Source; error: Error }) => void;
}

export interface UseInputControlsReturn {
  microphoneTrack?: TrackReference;
  microphoneToggle: ReturnType<typeof useTrackToggle<Track.Source.Microphone>>;
  cameraToggle: ReturnType<typeof useTrackToggle<Track.Source.Camera>>;
  screenShareToggle: ReturnType<typeof useTrackToggle<Track.Source.ScreenShare>>;
  handleAudioDeviceChange: (deviceId: string) => void;
  handleVideoDeviceChange: (deviceId: string) => void;
  handleMicrophoneDeviceSelectError: (error: Error) => void;
  handleCameraDeviceSelectError: (error: Error) => void;
  /** Why the microphone couldn't start or be listed. Cleared when it's pressed again or starts. */
  microphoneError?: Error;
  /** Why the camera couldn't start or be listed. Cleared when it's pressed again or starts. */
  cameraError?: Error;
}

export function useInputControls({
  saveUserChoices = true,
  onDeviceError,
}: UseInputControlsProps = {}): UseInputControlsReturn {
  const {
    local: { microphoneTrack },
  } = useSessionContext();

  // Screen share isn't tracked: cancelling its picker is also a `NotAllowedError`
  const [microphoneError, setMicrophoneError] = useState<Error>();
  const [cameraError, setCameraError] = useState<Error>();

  const microphoneToggle = useTrackToggle({
    source: Track.Source.Microphone,
    onDeviceError: (error) => {
      setMicrophoneError(error);
      onDeviceError?.({ source: Track.Source.Microphone, error });
    },
  });

  const cameraToggle = useTrackToggle({
    source: Track.Source.Camera,
    onDeviceError: (error) => {
      setCameraError(error);
      onDeviceError?.({ source: Track.Source.Camera, error });
    },
  });

  // Clear an error once the track starts, even if something else started it
  useEffect(() => {
    if (microphoneToggle.enabled) setMicrophoneError(undefined);
  }, [microphoneToggle.enabled]);
  useEffect(() => {
    if (cameraToggle.enabled) setCameraError(undefined);
  }, [cameraToggle.enabled]);

  const screenShareToggle = useTrackToggle({
    source: Track.Source.ScreenShare,
    onDeviceError: (error) => onDeviceError?.({ source: Track.Source.ScreenShare, error }),
  });

  const {
    saveAudioInputEnabled,
    saveVideoInputEnabled,
    saveAudioInputDeviceId,
    saveVideoInputDeviceId,
  } = usePersistentUserChoices({ preventSave: !saveUserChoices });

  const handleAudioDeviceChange = useCallback(
    (deviceId: string) => {
      saveAudioInputDeviceId(deviceId ?? 'default');
    },
    [saveAudioInputDeviceId],
  );

  const handleVideoDeviceChange = useCallback(
    (deviceId: string) => {
      saveVideoInputDeviceId(deviceId ?? 'default');
    },
    [saveVideoInputDeviceId],
  );

  const handleToggleCamera = useCallback(
    async (enabled?: boolean) => {
      setCameraError(undefined);
      if (screenShareToggle.enabled) {
        screenShareToggle.toggle(false);
      }
      await cameraToggle.toggle(enabled);
      // persist video input enabled preference
      saveVideoInputEnabled(!cameraToggle.enabled);
    },
    [cameraToggle, screenShareToggle, saveVideoInputEnabled],
  );

  const handleToggleMicrophone = useCallback(
    async (enabled?: boolean) => {
      setMicrophoneError(undefined);
      await microphoneToggle.toggle(enabled);
      // persist audio input enabled preference
      saveAudioInputEnabled(!microphoneToggle.enabled);
    },
    [microphoneToggle, saveAudioInputEnabled],
  );

  const handleToggleScreenShare = useCallback(
    async (enabled?: boolean) => {
      if (cameraToggle.enabled) {
        cameraToggle.toggle(false);
      }
      await screenShareToggle.toggle(enabled);
    },
    [cameraToggle, screenShareToggle],
  );
  // Opening the device menu asks for permission, so a blocked device can fail here first
  const handleMicrophoneDeviceSelectError = useCallback(
    (error: Error) => {
      setMicrophoneError(error);
      onDeviceError?.({ source: Track.Source.Microphone, error });
    },
    [onDeviceError],
  );

  const handleCameraDeviceSelectError = useCallback(
    (error: Error) => {
      setCameraError(error);
      onDeviceError?.({ source: Track.Source.Camera, error });
    },
    [onDeviceError],
  );

  return {
    microphoneTrack,
    cameraToggle: {
      ...cameraToggle,
      toggle: handleToggleCamera,
    },
    microphoneToggle: {
      ...microphoneToggle,
      toggle: handleToggleMicrophone,
    },
    screenShareToggle: {
      ...screenShareToggle,
      toggle: handleToggleScreenShare,
    },
    handleAudioDeviceChange,
    handleVideoDeviceChange,
    handleMicrophoneDeviceSelectError,
    handleCameraDeviceSelectError,
    microphoneError,
    cameraError,
  };
}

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

export interface UseStartCallProps {
  /** Starts the call instead of the session's `start`. */
  onStartCall?: (options: StartCallOptions) => void | Promise<void>;
  /** The devices to start the call with. Defaults to the session's own, the microphone. */
  tracks?: StartCallOptions['tracks'];
  /** Called when a call can't start, unless the microphone is why. */
  onCallError?: (error: unknown) => void;
  /** Called when the microphone can't start with the call. */
  onDeviceError?: UseInputControlsProps['onDeviceError'];
  /** Whether the call is on. */
  isConnected: boolean;
}

export interface UseStartCallReturn {
  start: () => void;
  /** Whether the call is starting. */
  pending: boolean;
  /** Why the call couldn't start. Cleared by the next `start`. */
  callError?: unknown;
  /** Why the microphone couldn't start with the call. The call can still go on without it. */
  microphoneError?: Error;
  /** Forgets `microphoneError`, such as once the microphone is on. */
  clearMicrophoneError: () => void;
}

/** Starts the session as a call. */
export function useStartCall({
  onStartCall,
  tracks,
  onCallError,
  onDeviceError,
  isConnected,
}: UseStartCallProps): UseStartCallReturn {
  const { start: startSession, connectionState } = useSessionContext();
  const [starting, setStarting] = useState(false);
  const [callError, setCallError] = useState<unknown>();
  const [microphoneError, setMicrophoneError] = useState<Error>();
  const startRef = useRef<AbortController>(undefined);

  useEffect(() => {
    if (!isConnected) return;
    // The session's `start` also waits for the agent, which may never join, so don't wait for it
    setStarting(false);
    return () => {
      // The call ended, so stop a `start` that's still waiting for the agent
      startRef.current?.abort();
      startRef.current = undefined;
      setMicrophoneError(undefined);
    };
  }, [isConnected]);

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
        : startSession({ signal: controller.signal, tracks }));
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
    start: () => void start(),
    pending: !isConnected && (starting || connectionState === ConnectionState.Connecting),
    callError,
    microphoneError,
    clearMicrophoneError: useCallback(() => setMicrophoneError(undefined), []),
  };
}

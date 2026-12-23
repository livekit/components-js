'use client';

import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  useLocalParticipantPermissions,
  useMaybeRoomContext,
  useTrackToggle,
  useVoiceAssistant,
} from '@livekit/components-react';
import { LocalAudioTrack, RemoteTrackPublication, Track } from 'livekit-client';
import { SquareIcon } from 'lucide-react';

import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';
import {
  AgentIconToggle,
  type AgentIconToggleProps,
  describeMediaError,
} from '@/components/agents-ui/agent-icon-toggle';
import { AgentAudioVisualizerBar } from '@/components/agents-ui/agent-audio-visualizer-bar';
import {
  AgentTrackControl,
  type AgentTrackControlProps,
} from '@/components/agents-ui/agent-track-control';
import { AgentTrackToggle } from '@/components/agents-ui/agent-track-toggle';
import { isDeviceError } from '@/components/agents-ui/agent-composer-call';
import {
  describeMicrophoneLabels,
  useAgentComposerContext,
} from '@/hooks/agents-ui/use-agent-composer';

/** `TrackSource.MICROPHONE`, spelled out to avoid importing the large protocol package. */
const MICROPHONE_SOURCE = 2;

interface UseSessionMicrophoneProps {
  onListeningChange?: (isListening: boolean) => void;
  onMicrophoneError?: (error: unknown) => void;
  /** Why the call didn't start normally. The microphone shows it if a device caused it. */
  callError?: unknown;
}

/** Connects the composer's microphone to the session's. */
export function useSessionMicrophone({
  onListeningChange,
  onMicrophoneError,
  callError,
}: UseSessionMicrophoneProps) {
  const [microphoneError, setMicrophoneError] = useState<unknown>();
  // `useTrackToggle` keeps its first `onDeviceError`, so read the latest callback from a ref
  const onMicrophoneErrorRef = useRef(onMicrophoneError);
  useEffect(() => {
    onMicrophoneErrorRef.current = onMicrophoneError;
  });
  const handleMicrophoneError = useCallback((error: unknown) => {
    setMicrophoneError(error);
    onMicrophoneErrorRef.current?.(error);
  }, []);
  const microphone = useTrackToggle({
    source: Track.Source.Microphone,
    onDeviceError: handleMicrophoneError,
  });
  // Clear an earlier error once the microphone turns on, whatever turned it on
  useEffect(() => {
    if (microphone.enabled) setMicrophoneError(undefined);
  }, [microphone.enabled]);
  // A call goes on without a blocked microphone, so say why it's off
  useEffect(() => {
    if (isDeviceError(callError)) setMicrophoneError(callError);
  }, [callError]);
  const permissions = useLocalParticipantPermissions();
  // Assume it's allowed until permissions arrive, so the button doesn't pop in
  const canPublishMicrophone =
    !permissions ||
    (permissions.canPublish &&
      (permissions.canPublishSources.length === 0 ||
        permissions.canPublishSources.includes(MICROPHONE_SOURCE)));

  const microphoneTrack = microphone.track?.track;

  return {
    isListening: microphone.enabled,
    canPublishMicrophone,
    // Leaving it out hides the button when the token can't publish audio
    onListeningChange: canPublishMicrophone
      ? (next: boolean) => {
          onListeningChange?.(next);
          setMicrophoneError(undefined);
          microphone.toggle(next).catch(handleMicrophoneError);
        }
      : undefined,
    isMicrophonePending: microphone.pending,
    microphoneError,
    onMicrophoneListError: handleMicrophoneError,
    microphoneTrack: microphoneTrack instanceof LocalAudioTrack ? microphoneTrack : undefined,
  };
}

/**
 * Pauses the agent's audio while the microphone is off. A component, so sessions that don't pause
 * don't look for the agent's track.
 */
export function PauseAgentAudio({ isListening }: { isListening: boolean }) {
  // Not `useAgent`, which restarts the session's timer for the agent to join
  const agentAudio = useVoiceAssistant().audioTrack?.publication;
  // Pausing keeps the subscription, so the agent's audio resumes as soon as the microphone is on
  useEffect(() => {
    if (agentAudio instanceof RemoteTrackPublication) agentAudio.setEnabled(isListening);
  }, [agentAudio, isListening]);
  useEffect(() => {
    if (!(agentAudio instanceof RemoteTrackPublication)) return;
    // Leave the agent audible when pausing stops or the composer unmounts
    return () => agentAudio.setEnabled(true);
  }, [agentAudio]);
  return null;
}

/** Bars that follow the microphone, or a stop icon when there's no track to follow. */
function ListeningIcon({
  track,
}: {
  track: ComponentProps<typeof AgentAudioVisualizerBar>['audioTrack'];
}) {
  if (!track) return <SquareIcon className="size-3 fill-current" />;
  return (
    <AgentAudioVisualizerBar
      size="icon"
      state="speaking"
      audioTrack={track}
      aria-hidden
      className="h-5 text-current"
    />
  );
}

/**
 * Mutes during a call, with the control bar's microphone control. It has no bars, since the call
 * button shows them.
 */
function CallMicrophone({
  className,
  onMediaDeviceError,
  deviceSelectLabel,
  requestPermissionsWhenPressed,
  ...props
}: Omit<AgentTrackControlProps, 'kind' | 'source' | 'variant' | 'size' | 'audioTrack'>) {
  const room = useMaybeRoomContext();
  const size = buttonVariants({ variant: null, size: 'icon' });
  // The menu switches the room's microphone, so there's none without a room
  if (!room) {
    return (
      <AgentTrackToggle
        {...props}
        // Red would read as an error in the composer
        variant="subtle"
        source="microphone"
        className={cn(size, 'min-w-fit self-end px-0', className)}
      />
    );
  }
  return (
    <AgentTrackControl
      {...props}
      // Red would read as an error in the composer
      variant="subtle"
      kind="audioinput"
      source="microphone"
      onMediaDeviceError={onMediaDeviceError}
      deviceSelectLabel={deviceSelectLabel}
      requestPermissionsWhenPressed={requestPermissionsWhenPressed}
      // As tall as the send button, whose size differs between shadcn styles
      className={cn(size, 'w-auto gap-0 self-end border-0 [&>button]:h-full!', className)}
    />
  );
}

/**
 * Props for the AgentComposerMicrophone component.
 */
export type AgentComposerMicrophoneProps = Omit<
  AgentIconToggleProps,
  'pressed' | 'onPressedChange' | 'icon' | 'error' | 'tooltip' | 'pending'
> & {
  /**
   * Shows the button before a call too, where it chooses whether the call starts muted. Only used
   * when the composer has a call button.
   * @defaultValue false
   */
  showBeforeCall?: boolean;
};

/**
 * Turns the microphone on and off. While listening, bars move with your voice, so you can see the
 * microphone works; without a track, it shows a stop icon. It shows a spinner while starting, and a
 * crossed-out waveform with a badge when the microphone can't start. Its tooltip names it, or says
 * what went wrong and how to fix it, and screen readers announce errors as they happen. `icons` on
 * `AgentComposer` replaces each icon, and children replace them all. Renders nothing without
 * `onListeningChange`.
 *
 * When the composer has a call button, it only shows during a call unless `showBeforeCall` is set,
 * and mutes without hanging up. Inside `SessionProvider` it's then the same control as in `AgentControlBar`, with a menu to
 * pick a microphone, and only takes `disabled`, `aria-label`, and `className`.
 *
 * @extends AgentIconToggleProps
 */
export function AgentComposerMicrophone({
  showBeforeCall = false,
  disabled,
  className,
  children,
  'aria-label': ariaLabel,
  ...props
}: AgentComposerMicrophoneProps) {
  const {
    isListening = false,
    onListeningChange,
    isMicrophonePending = false,
    microphoneError,
    microphoneTrack,
    onMicrophoneListError,
    isInCall,
    onCallChange,
    isCallPending,
    callDisabled,
    startsWithMicrophone = true,
    onStartsWithMicrophoneChange,
    labels,
    icons,
    disabled: composerDisabled,
  } = useAgentComposerContext('AgentComposerMicrophone');
  const hasCallButton = !!onCallChange;
  const isBeforeCall = hasCallButton && !isInCall;
  if (!onListeningChange || (isBeforeCall && !showBeforeCall)) return null;

  const errorLabels = describeMicrophoneLabels(labels);
  // Listening can always stop, such as while the session reconnects
  const isDisabled = disabled || (composerDisabled && !isListening);

  if (hasCallButton) {
    return (
      <CallMicrophone
        // Before a call, it's a choice for when the call starts, so the microphone stays off
        pressed={isBeforeCall ? startsWithMicrophone : isListening}
        pending={!isBeforeCall && isMicrophonePending}
        disabled={isBeforeCall ? disabled || callDisabled || isCallPending : isDisabled}
        onPressedChange={isBeforeCall ? onStartsWithMicrophoneChange : onListeningChange}
        requestPermissionsWhenPressed={!isBeforeCall}
        onMediaDeviceError={onMicrophoneListError}
        error={microphoneError}
        errorLabels={errorLabels}
        tooltip={ariaLabel ?? labels.microphone}
        aria-label={ariaLabel ?? labels.microphone}
        deviceSelectLabel={labels.microphoneSelect}
        className={className}
      />
    );
  }

  const error = describeMediaError('Microphone', microphoneError, errorLabels);

  return (
    <AgentIconToggle
      data-slot="agent-composer-microphone"
      pressed={isListening && !error}
      pending={isMicrophonePending}
      error={error}
      tooltip={ariaLabel ?? labels.microphone}
      onPressedChange={onListeningChange}
      disabled={isDisabled}
      aria-label={ariaLabel ?? error?.label ?? labels.microphone}
      icon={
        children ??
        (error
          ? icons.microphoneError
          : isListening
            ? (icons.stop ?? <ListeningIcon track={microphoneTrack} />)
            : icons.microphone)
      }
      className={cn(
        // The send button's size, which differs between shadcn styles. `Toggle`'s own minimum width
        // and padding could make it wider.
        buttonVariants({ variant: null, size: 'icon' }),
        'min-w-fit px-0',
        // A hit area 4px larger on each side
        "text-muted-foreground hover:bg-accent hover:text-foreground self-end after:absolute after:-inset-1 after:content-['']",
        className,
      )}
      {...props}
    />
  );
}

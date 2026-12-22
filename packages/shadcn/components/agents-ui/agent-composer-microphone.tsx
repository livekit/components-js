'use client';

import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  useAgent,
  useLocalParticipantPermissions,
  useTrackToggle,
} from '@livekit/components-react';
import { LocalAudioTrack, RemoteTrackPublication, Track } from 'livekit-client';
import { SquareIcon } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { AgentAudioVisualizerBar } from '@/components/agents-ui/agent-audio-visualizer-bar';
import { useAgentComposerContext } from '@/hooks/agents-ui/use-agent-composer';

/** `TrackSource.MICROPHONE`, spelled out to avoid importing the large protocol package. */
const MICROPHONE_SOURCE = 2;

interface UseSessionMicrophoneProps {
  isListening?: boolean;
  onListeningChange?: (isListening: boolean) => void;
  onMicrophoneError?: (error: unknown) => void;
  pauseAgentAudio?: boolean;
}

/** Connects the composer's microphone to the session's. Used by `AgentComposer` without `onSend`. */
export function useSessionMicrophone({
  isListening,
  onListeningChange,
  onMicrophoneError,
  pauseAgentAudio = false,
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
  const permissions = useLocalParticipantPermissions();
  // Assume it's allowed until permissions arrive, so the button doesn't pop in
  const canPublishMicrophone =
    !permissions ||
    (permissions.canPublish &&
      (permissions.canPublishSources.length === 0 ||
        permissions.canPublishSources.includes(MICROPHONE_SOURCE)));

  // Pausing keeps the subscription, so the agent's audio resumes as soon as the microphone is on
  const inCall = isListening ?? microphone.enabled;
  const agentAudio = useAgent().microphoneTrack?.publication;
  useEffect(() => {
    if (pauseAgentAudio && agentAudio instanceof RemoteTrackPublication) {
      agentAudio.setEnabled(inCall);
    }
  }, [pauseAgentAudio, agentAudio, inCall]);
  useEffect(() => {
    if (!pauseAgentAudio || !(agentAudio instanceof RemoteTrackPublication)) return;
    // Leave the agent audible when pausing stops or the composer unmounts
    return () => agentAudio.setEnabled(true);
  }, [pauseAgentAudio, agentAudio]);

  const microphoneTrack = microphone.track?.track;

  return {
    isListening: inCall,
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
    microphoneTrack: microphoneTrack instanceof LocalAudioTrack ? microphoneTrack : undefined,
  };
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
 * Props for the AgentComposerMicrophone component.
 */
export type AgentComposerMicrophoneProps = Omit<
  ComponentProps<typeof Toggle>,
  'pressed' | 'defaultPressed' | 'onPressedChange'
>;

/**
 * Turns the microphone on and off. While listening, bars move with your voice, so you can see the
 * microphone works; without a track, it shows a stop icon. It shows a spinner while starting, and a
 * crossed-out waveform when the microphone can't start. Its tooltip names it, or says what
 * went wrong and how to fix it, and screen readers announce errors as they happen. `icons` on
 * `AgentComposer` replaces each icon, and children replace them all. Renders nothing without
 * `onListeningChange`.
 *
 * @extends ComponentProps<typeof Toggle>
 */
export function AgentComposerMicrophone({
  disabled,
  className,
  children,
  'aria-label': ariaLabel,
  ...props
}: AgentComposerMicrophoneProps) {
  const {
    isListening = false,
    onListeningChange,
    isMicrophonePending,
    microphoneError,
    microphoneTrack,
    labels,
    icons,
    disabled: composerDisabled,
  } = useAgentComposerContext('AgentComposerMicrophone');
  const [tooltipOpen, setTooltipOpen] = useState(false);
  // Tooltips don't open on touch, so show the error when it follows a press
  const pressedRef = useRef(false);
  useEffect(() => {
    if (microphoneError !== undefined && pressedRef.current) setTooltipOpen(true);
    if (microphoneError !== undefined || isListening) pressedRef.current = false;
  }, [microphoneError, isListening]);
  if (!onListeningChange) return null;

  // Browsers reject with a DOMException, which isn't always an `Error`
  const blocked =
    typeof microphoneError === 'object' &&
    microphoneError !== null &&
    'name' in microphoneError &&
    microphoneError.name === 'NotAllowedError';
  const error =
    microphoneError === undefined
      ? undefined
      : blocked
        ? { label: labels.microphoneBlocked, hint: labels.microphoneBlockedHint }
        : { label: labels.microphoneUnavailable, hint: labels.microphoneUnavailableHint };

  // The tooltip stays mounted so the button keeps focus when an error comes or goes
  return (
    <TooltipProvider>
      <Tooltip open={tooltipOpen} onOpenChange={setTooltipOpen}>
        <TooltipTrigger asChild>
          <Toggle
            data-slot="agent-composer-microphone"
            data-error={error ? '' : undefined}
            pressed={isListening && !error}
            // Ignore presses while starting; disabling would drop keyboard focus
            onPressedChange={
              isMicrophonePending
                ? undefined
                : (next) => {
                    pressedRef.current = true;
                    onListeningChange(next);
                  }
            }
            disabled={disabled || composerDisabled}
            aria-busy={isMicrophonePending || undefined}
            aria-label={ariaLabel ?? error?.label ?? labels.listen}
            className={cn(
              // A 44px hit area around the 36px button
              "text-muted-foreground hover:bg-accent hover:text-foreground relative h-9 min-w-9 cursor-pointer self-end aria-busy:cursor-progress after:absolute after:-inset-1 after:content-['']",
              // The tooltip trigger overwrites `data-state`
              'aria-pressed:bg-accent aria-pressed:text-accent-foreground',
              className,
            )}
            {...props}
          >
            {children ??
              (isMicrophonePending
                ? icons.microphonePending
                : error
                  ? icons.microphoneError
                  : isListening
                    ? (icons.stop ?? <ListeningIcon track={microphoneTrack} />)
                    : icons.microphone)}
          </Toggle>
        </TooltipTrigger>
        <TooltipContent className="flex flex-col gap-0.5">
          {error ? (
            <>
              <span className="font-medium">{error.label}</span>
              <span>{error.hint}</span>
            </>
          ) : isListening ? (
            labels.stopListening
          ) : (
            labels.listen
          )}
        </TooltipContent>
      </Tooltip>
      {/* Changing a focused button's name is rarely announced, so announce errors here */}
      <span role="status" className="sr-only">
        {error ? `${error.label}. ${error.hint}` : ''}
      </span>
    </TooltipProvider>
  );
}

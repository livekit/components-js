'use client';

import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  useAgent,
  useLocalParticipantPermissions,
  useTrackToggle,
} from '@livekit/components-react';
import { RemoteTrackPublication, Track } from 'livekit-client';

import { cn } from '@/lib/utils';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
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
  };
}

/**
 * Props for the AgentComposerMicrophone component.
 */
export type AgentComposerMicrophoneProps = Omit<
  ComponentProps<typeof Toggle>,
  'pressed' | 'defaultPressed' | 'onPressedChange'
>;

/**
 * Turns the microphone on and off. It shows a stop icon while listening, a spinner while starting,
 * and a crossed-out waveform with a tooltip when the microphone can't start. `icons` on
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
    labels,
    icons,
    disabled: composerDisabled,
  } = useAgentComposerContext('AgentComposerMicrophone');
  const [tooltipOpen, setTooltipOpen] = useState(false);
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
      <Tooltip open={error !== undefined && tooltipOpen} onOpenChange={setTooltipOpen}>
        <TooltipTrigger asChild>
          <Toggle
            data-slot="agent-composer-microphone"
            data-error={error ? '' : undefined}
            pressed={isListening && !error}
            // Ignore presses while starting; disabling would drop keyboard focus
            onPressedChange={isMicrophonePending ? undefined : onListeningChange}
            disabled={disabled || composerDisabled}
            aria-busy={isMicrophonePending || undefined}
            aria-label={ariaLabel ?? error?.label ?? labels.listen}
            className={cn(
              // A 44px hit area around the 36px button
              "text-muted-foreground hover:bg-accent hover:text-foreground relative h-9 min-w-9 cursor-pointer self-end after:absolute after:-inset-1 after:content-['']",
              // The tooltip trigger overwrites `data-state`
              'aria-pressed:text-foreground',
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
                    ? icons.stop
                    : icons.microphone)}
          </Toggle>
        </TooltipTrigger>
        <TooltipContent className="flex flex-col gap-0.5">
          <span className="font-medium">{error?.label}</span>
          <span>{error?.hint}</span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

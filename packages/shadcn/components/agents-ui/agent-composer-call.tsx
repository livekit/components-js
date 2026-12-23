'use client';

import { type ComponentProps, useCallback, useEffect, useRef, useState } from 'react';
import { type UseSessionReturn } from '@livekit/components-react';
import { ConnectionState } from 'livekit-client';

import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';
import { AgentAudioVisualizerBar } from '@/components/agents-ui/agent-audio-visualizer-bar';
import {
  AgentIconToggle,
  type AgentIconToggleProps,
  describeMediaError,
} from '@/components/agents-ui/agent-icon-toggle';
import {
  describeMicrophoneLabels,
  useAgentComposerContext,
  type AgentComposerCallOptions,
  type AgentComposerCallState,
} from '@/hooks/agents-ui/use-agent-composer';

const DEVICE_ERROR_NAMES = [
  'NotAllowedError',
  'NotFoundError',
  'NotReadableError',
  'OverconstrainedError',
];

/** Whether a call failed to start because of the microphone, rather than the connection. */
export function isDeviceError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    DEVICE_ERROR_NAMES.includes(String(error.name))
  );
}

/** Starts and ends the session as a call. Used by `AgentComposer` with `call`. */
export function useSessionCall(
  session: UseSessionReturn | undefined,
  onCallError?: (error: unknown) => void,
): AgentComposerCallState {
  const [starting, setStarting] = useState(false);
  const [callError, setCallError] = useState<unknown>();
  const startRef = useRef<AbortController>(undefined);
  const connectionState = session?.connectionState ?? ConnectionState.Disconnected;
  const isInCall =
    connectionState !== ConnectionState.Disconnected &&
    connectionState !== ConnectionState.Connecting;

  // `start` also waits for the agent, which may never join, so it isn't what ends the wait
  useEffect(() => {
    if (isInCall) setStarting(false);
  }, [isInCall]);

  const onCallChange = useCallback(
    (next: boolean, { microphone }: AgentComposerCallOptions) => {
      if (!session) return;
      const previous = startRef.current;
      if (!next) {
        startRef.current = undefined;
        void session.end();
        // Stop an earlier `start` that's still waiting for the agent
        previous?.abort();
        return;
      }
      previous?.abort();
      const controller = new AbortController();
      startRef.current = controller;
      setCallError(undefined);
      setStarting(true);
      session
        .start({
          signal: controller.signal,
          // The default turns it on
          ...(!microphone && { tracks: { microphone: { enabled: false } } }),
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setCallError(error);
          onCallError?.(error);
        })
        .finally(() => {
          if (startRef.current === controller) setStarting(false);
        });
    },
    [session, onCallError],
  );

  return {
    isInCall,
    onCallChange,
    isCallPending: !isInCall && (starting || connectionState === ConnectionState.Connecting),
    callError,
  };
}

/** Bars that follow the microphone, and rest while it's muted. */
function CallIcon({
  track,
}: {
  track: ComponentProps<typeof AgentAudioVisualizerBar>['audioTrack'];
}) {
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
 * Props for the AgentComposerCall component.
 */
export type AgentComposerCallProps = Omit<
  AgentIconToggleProps,
  'pressed' | 'onPressedChange' | 'icon' | 'error' | 'tooltip' | 'pending'
>;

/**
 * Starts a call, then ends it. It shows a waveform before a call, a spinner while the call starts,
 * and bars that move with your voice during one, which rest while you're muted. When a call can't start, its tooltip says why. To mute without
 * hanging up, use `AgentComposerMicrophone` beside it. `icons` and `labels` on `AgentComposer`
 * replace its icons and text, and children replace every icon. Renders nothing unless
 * `AgentComposer` has `call` or `onCallChange`.
 *
 * @extends AgentIconToggleProps
 */
export function AgentComposerCall({
  disabled,
  className,
  children,
  'aria-label': ariaLabel,
  ...props
}: AgentComposerCallProps) {
  const {
    isInCall = false,
    onCallChange,
    isCallPending = false,
    callError,
    callDisabled,
    isListening,
    microphoneTrack,
    startsWithMicrophone = true,
    labels,
    icons,
  } = useAgentComposerContext('AgentComposerCall');
  if (!onCallChange) return null;

  const hasError = !isInCall && callError !== undefined && callError !== null;
  const error = !hasError
    ? undefined
    : isDeviceError(callError)
      ? describeMediaError('Microphone', callError, describeMicrophoneLabels(labels))
      : { label: labels.callFailed, hint: labels.callFailedHint };
  const label = ariaLabel ?? (isInCall ? labels.endCall : labels.startCall);

  return (
    <AgentIconToggle
      data-slot="agent-composer-call"
      data-in-call={isInCall ? '' : undefined}
      pressed={isInCall}
      // Its name says what a press does, so it's a plain button to screen readers, not a toggle
      aria-pressed={undefined}
      pending={isCallPending}
      error={error}
      tooltip={label}
      onPressedChange={(next) => onCallChange(next, { microphone: startsWithMicrophone })}
      // A call can always end
      disabled={disabled || (callDisabled && !isInCall)}
      aria-label={label}
      icon={
        children ??
        (isInCall
          ? (icons.endCall ?? <CallIcon track={isListening ? microphoneTrack : undefined} />)
          : icons.startCall)
      }
      className={cn(
        // The send button's size, as in `AgentComposerMicrophone`
        buttonVariants({ variant: null, size: 'icon' }),
        'min-w-fit px-0',
        "text-muted-foreground hover:bg-accent hover:text-foreground self-end after:absolute after:-inset-1 after:content-['']",
        className,
      )}
      {...props}
    />
  );
}

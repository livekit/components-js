import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { type TrackReferenceOrPlaceholder } from '@livekit/components-react';
import { type LocalAudioTrack } from 'livekit-client';

export interface UseAgentComposerProps {
  /**
   * Sends the message. The text stays in the composer, which can't send again until this finishes.
   * It clears when this resolves and stays when it rejects, and `onError` is called.
   */
  onSend: (message: string) => void | Promise<void>;
  /** The text in the composer, when controlled. */
  value?: string;
  /** The initial text in the composer, when uncontrolled. */
  defaultValue?: string;
  /** Called whenever the text changes. */
  onValueChange?: (value: string) => void;
  /** Prevents sending. */
  disabled?: boolean;
  /** Called when `onSend` rejects, such as to show a toast. */
  onError?: (error: unknown) => void;
}

export interface UseAgentComposerReturn {
  value: string;
  setValue: (value: string) => void;
  /** Sends the current text, if `canSubmit` is true, and clears it once it's sent. */
  submit: () => void;
  /** Whether the current text can be sent. */
  canSubmit: boolean;
  /** Whether a message is sending. Nothing else can be sent until it finishes. */
  sending: boolean;
  disabled: boolean;
}

/**
 * Headless state for a message composer. While a message sends, `sending` is true and `canSubmit`
 * is false. The text clears once the message is sent, and stays if it fails, so nothing is lost.
 *
 * @example
 * ```tsx
 * const { send } = useChat();
 * const { value, setValue, submit, canSubmit } = useAgentComposer({ onSend: send });
 * ```
 */
export function useAgentComposer({
  onSend,
  value: valueProp,
  defaultValue = '',
  onValueChange,
  disabled = false,
  onError,
}: UseAgentComposerProps): UseAgentComposerReturn {
  const [uncontrolledValue, setUncontrolledValue] = useState(defaultValue);
  const isControlled = valueProp !== undefined;
  const value = isControlled ? valueProp : uncontrolledValue;
  const [sending, setSending] = useState(false);

  const setValue = useCallback(
    (next: string) => {
      if (!isControlled) setUncontrolledValue(next);
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  const message = value.trim();
  const canSubmit = !disabled && !sending && message.length > 0;

  const submit = useCallback(() => {
    if (!canSubmit) return;

    setSending(true);
    Promise.resolve()
      .then(() => onSend(message))
      .then(
        () => setValue(''),
        (error: unknown) => onError?.(error),
      )
      .finally(() => setSending(false));
  }, [canSubmit, message, onSend, onError, setValue]);

  return { value, setValue, submit, canSubmit, sending, disabled };
}

/**
 * Text the composer shows and announces. Pass any of these to `AgentComposer`'s `labels` to
 * translate or reword them.
 */
export interface AgentComposerLabels {
  /** The input's accessible name. */
  message: string;
  /** The input's placeholder. */
  placeholder: string;
  /** The input's placeholder while the microphone is on. */
  listening: string;
  /** The input's placeholder while the session connects. */
  connecting: string;
  /** The send button's tooltip and accessible name. */
  send: string;
  /** The send button's tooltip and accessible name while a message sends. */
  sending: string;
  /** The microphone button's tooltip and accessible name, whether it's on or off. */
  microphone: string;
  /** The microphone button's name when access is blocked. */
  microphoneBlocked: string;
  /** The tooltip under `microphoneBlocked`, saying how to allow access. */
  microphoneBlockedHint: string;
  /** The microphone button's name when there's no microphone. */
  microphoneNotFound: string;
  /** The tooltip under `microphoneNotFound`, saying what to do. */
  microphoneNotFoundHint: string;
  /** The microphone button's name when the microphone can't start for another reason. */
  microphoneUnavailable: string;
  /** The tooltip under `microphoneUnavailable`, saying how to retry. */
  microphoneUnavailableHint: string;
  /** The accessible name of the menu that picks a microphone, shown during a call. */
  microphoneSelect: string;
  /** The call button's tooltip and accessible name before a call. */
  startCall: string;
  /** The call button's tooltip and accessible name during a call. */
  endCall: string;
  /** The call button's tooltip when a call can't start. */
  callFailed: string;
  /** The tooltip under `callFailed`, saying how to retry. */
  callFailedHint: string;
}

/** The composer's microphone error text, in the form `describeMediaError` takes. */
export function describeMicrophoneLabels(labels: AgentComposerLabels) {
  return {
    blocked: labels.microphoneBlocked,
    blockedHint: labels.microphoneBlockedHint,
    notFound: labels.microphoneNotFound,
    notFoundHint: labels.microphoneNotFoundHint,
    unavailable: labels.microphoneUnavailable,
    unavailableHint: labels.microphoneUnavailableHint,
  };
}

/**
 * Icons the composer's buttons show. Pass any of these to `AgentComposer`'s `icons` to replace
 * them.
 */
export interface AgentComposerIcons {
  /** The send button. */
  send: ReactNode;
  /** The send button while a message sends. */
  sending: ReactNode;
  /** The microphone button. */
  microphone: ReactNode;
  /** The microphone button while listening. Replaces the live bars, or the stop icon without a track. */
  stop?: ReactNode;
  /** The microphone button when the microphone is blocked or unavailable. */
  microphoneError: ReactNode;
  /** The call button before a call. */
  startCall: ReactNode;
  /** The call button during a call. Replaces the live bars. */
  endCall?: ReactNode;
}

/** What was chosen before a call starts. */
export interface AgentComposerCallOptions {
  /** Whether to start with the microphone on. `false` if it was muted before the call. */
  microphone: boolean;
}

/** The call that `AgentComposer`'s call button starts and ends. */
export interface AgentComposerCallState {
  /** Whether a call is on, muted or not. */
  isInCall?: boolean;
  /** Called with `true` to start a call and `false` to end it. */
  onCallChange?: (isInCall: boolean, options: AgentComposerCallOptions) => void;
  /** Whether a call is starting. */
  isCallPending?: boolean;
  /** Why the call couldn't start. The call button shows it until a call is on. */
  callError?: unknown;
}

/** What `AgentComposer` shares with its parts. */
export interface AgentComposerContextValue extends UseAgentComposerReturn, AgentComposerCallState {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  labels: AgentComposerLabels;
  icons: AgentComposerIcons;
  connecting: boolean;
  isListening?: boolean;
  onListeningChange?: (isListening: boolean) => void;
  isMicrophonePending?: boolean;
  microphoneError?: unknown;
  microphoneTrack?: LocalAudioTrack | TrackReferenceOrPlaceholder;
  /** Called when the microphones can't be listed. */
  onMicrophoneListError?: (error: Error) => void;
  /** Whether a call can't start. The composer can be disabled only because there's no call yet. */
  callDisabled?: boolean;
  /** Whether the call's controls show before a call too. */
  showControlsBeforeCall?: boolean;
  /** Whether the next call starts with the microphone on. */
  startsWithMicrophone?: boolean;
  onStartsWithMicrophoneChange?: (startsWithMicrophone: boolean) => void;
}

export const AgentComposerContext = createContext<AgentComposerContextValue | null>(null);

export function useAgentComposerContext(component: string) {
  const context = useContext(AgentComposerContext);
  if (!context) {
    throw new Error(`${component} must be used inside AgentComposer`);
  }
  return context;
}

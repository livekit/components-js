'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  useAgent,
  useChat,
  useConnectionState,
  useLocalParticipantPermissions,
  useTrackToggle,
} from '@livekit/components-react';
import { ConnectionState, RemoteTrackPublication, Track } from 'livekit-client';
import {
  AudioLinesIcon,
  AudioLinesOffIcon,
  LoaderIcon,
  SendHorizontal,
  SquareIcon,
} from 'lucide-react';
import { Slot } from 'radix-ui';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  useAgentComposer,
  type UseAgentComposerProps,
  type UseAgentComposerReturn,
} from '@/hooks/agents-ui/use-agent-composer';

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
  /** The microphone button's accessible name. */
  listen: string;
  /** The microphone button's name when access is blocked. */
  microphoneBlocked: string;
  /** The tooltip under `microphoneBlocked`, saying how to allow access. */
  microphoneBlockedHint: string;
  /** The microphone button's name when the microphone can't start for another reason. */
  microphoneUnavailable: string;
  /** The tooltip under `microphoneUnavailable`, saying how to retry. */
  microphoneUnavailableHint: string;
}

export const defaultAgentComposerLabels: AgentComposerLabels = {
  message: 'Message',
  placeholder: 'Message',
  listening: 'Listening…',
  connecting: 'Connecting…',
  send: 'Send message',
  sending: 'Sending…',
  listen: 'Voice',
  microphoneBlocked: 'Microphone blocked',
  microphoneBlockedHint: "Allow it in your browser's site settings.",
  microphoneUnavailable: 'Microphone unavailable',
  microphoneUnavailableHint: 'Click to try again.',
};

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
  /** The microphone button while listening. */
  stop: ReactNode;
  /** The microphone button while the microphone starts. */
  microphonePending: ReactNode;
  /** The microphone button when the microphone is blocked or unavailable. */
  microphoneError: ReactNode;
}

export const defaultAgentComposerIcons: AgentComposerIcons = {
  send: <SendHorizontal />,
  sending: (
    <LoaderIcon className="animate-spin motion-reduce:animate-[spin_1.5s_linear_infinite]" />
  ),
  microphone: <AudioLinesIcon />,
  stop: <SquareIcon className="size-3 fill-current" />,
  microphonePending: (
    <LoaderIcon className="animate-spin motion-reduce:animate-[spin_1.5s_linear_infinite]" />
  ),
  microphoneError: <AudioLinesOffIcon />,
};

/** Fills in a default for each value that's missing or `undefined`, such as an untranslated label. */
function withDefaults<T extends object>(defaults: T, values: Partial<T> = {}): T {
  const defined = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  );
  return { ...defaults, ...defined };
}

/** `TrackSource.MICROPHONE`, spelled out to avoid importing the large protocol package. */
const MICROPHONE_SOURCE = 2;

/** The default layout's field: a bordered box with a focus ring around the input. */
const DEFAULT_FIELD_CLASS_NAME = cn(
  'border-input rounded-lg border p-2 pl-3 transition-[color,box-shadow]',
  'has-[[data-slot=agent-composer-input]:focus-visible]:border-ring',
  'has-[[data-slot=agent-composer-input]:focus-visible]:ring-ring/50',
  'has-[[data-slot=agent-composer-input]:focus-visible]:ring-[3px]',
);

interface AgentComposerContextValue extends UseAgentComposerReturn {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  labels: AgentComposerLabels;
  icons: AgentComposerIcons;
  connecting: boolean;
  isListening?: boolean;
  onListeningChange?: (isListening: boolean) => void;
  isMicrophonePending?: boolean;
  microphoneError?: unknown;
}

// `FormEvent` in older React types and `SubmitEvent` in newer ones
type FormSubmitEvent = Parameters<NonNullable<ComponentProps<'form'>['onSubmit']>>[0];

const AgentComposerContext = createContext<AgentComposerContextValue | null>(null);

function useAgentComposerContext(component: string) {
  const context = useContext(AgentComposerContext);
  if (!context) {
    throw new Error(`${component} must be used inside AgentComposer`);
  }
  return context;
}

/**
 * Props for the AgentComposer component.
 */
export interface AgentComposerProps
  extends
    Omit<ComponentProps<'form'>, 'onError' | 'defaultValue'>,
    Partial<Omit<UseAgentComposerProps, 'onSend'>> {
  /**
   * Sends the message. The input locks until it finishes, then clears, or keeps the text if it
   * fails. When omitted, messages go to the session's chat, and the composer is disabled until the
   * session connects. Without `onSend`, render the composer inside `SessionProvider`, or it
   * throws.
   */
  onSend?: UseAgentComposerProps['onSend'];
  /** Whether the microphone is on. Without `onSend`, it follows the session's microphone. */
  isListening?: boolean;
  /** Called when the microphone button is pressed. With `onSend`, pass it to show the button. */
  onListeningChange?: (isListening: boolean) => void;
  /** Whether the microphone is starting. Without `onSend`, it's set for you. */
  isMicrophonePending?: boolean;
  /** Why the microphone couldn't start, such as a `NotAllowedError`. Without `onSend`, it's set for you. */
  microphoneError?: unknown;
  /** Called when the session's microphone can't start. Only used without `onSend`. */
  onMicrophoneError?: (error: unknown) => void;
  /**
   * Pauses the agent's audio while the microphone is off, so the button starts and ends a call.
   * Only used without `onSend`.
   */
  pauseAgentAudio?: boolean;
  /** The default layout's placeholder, replaced by `labels.listening` while listening. */
  placeholder?: string;
  /** Text the composer shows and announces. */
  labels?: Partial<AgentComposerLabels>;
  /** Icons the composer's buttons show. */
  icons?: Partial<AgentComposerIcons>;
  /**
   * Render as the child element instead of a `<form>`. The child must render a form, such as your
   * own form component, or the send button can't submit.
   * @defaultValue false
   */
  asChild?: boolean;
}

function AgentComposerRoot({
  onSend,
  value,
  defaultValue,
  onValueChange,
  disabled,
  onError,
  isListening,
  onListeningChange,
  isMicrophonePending,
  microphoneError,
  placeholder,
  labels: labelsProp,
  icons: iconsProp,
  connecting = false,
  asChild = false,
  className,
  children,
  onSubmit,
  ...props
}: Omit<AgentComposerProps, 'onMicrophoneError' | 'pauseAgentAudio'> &
  Pick<UseAgentComposerProps, 'onSend'> & { connecting?: boolean }) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composer = useAgentComposer({
    onSend,
    value,
    defaultValue,
    onValueChange,
    disabled,
    onError,
  });
  const labels = withDefaults(defaultAgentComposerLabels, labelsProp);
  const icons = withDefaults(defaultAgentComposerIcons, iconsProp);
  const Comp = asChild ? Slot.Root : 'form';

  const handleSubmit = (event: FormSubmitEvent) => {
    onSubmit?.(event);
    // `onSubmit` can cancel the send with `preventDefault`, as Enter's `onKeyDown` can
    const canceled = event.defaultPrevented;
    event.preventDefault();
    if (canceled) return;
    // Keep focus in the input when the send button is clicked
    inputRef.current?.focus();
    composer.submit();
  };

  return (
    <AgentComposerContext.Provider
      value={{
        ...composer,
        inputRef,
        labels,
        icons,
        connecting,
        isListening,
        onListeningChange,
        isMicrophonePending,
        microphoneError,
      }}
    >
      <Comp
        data-slot="agent-composer"
        data-disabled={composer.disabled ? '' : undefined}
        data-sending={composer.sending ? '' : undefined}
        data-listening={isListening ? '' : undefined}
        onSubmit={handleSubmit}
        className={cn('flex flex-col gap-1.5 text-sm', className)}
        {...props}
      >
        {children ?? (
          <AgentComposerField className={DEFAULT_FIELD_CLASS_NAME}>
            <AgentComposerInput placeholder={isListening ? undefined : placeholder} />
            <AgentComposerMicrophone />
            <AgentComposerSubmit />
          </AgentComposerField>
        )}
      </Comp>
    </AgentComposerContext.Provider>
  );
}

function SessionChatComposer({
  disabled,
  isListening,
  onListeningChange,
  onMicrophoneError,
  pauseAgentAudio = false,
  ...props
}: AgentComposerProps) {
  const { send } = useChat();
  const connectionState = useConnectionState();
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

  const handleSend = async (message: string) => {
    await send(message);
  };

  return (
    <AgentComposerRoot
      {...props}
      onSend={handleSend}
      disabled={disabled || connectionState !== ConnectionState.Connected}
      connecting={
        connectionState === ConnectionState.Connecting ||
        connectionState === ConnectionState.Reconnecting ||
        connectionState === ConnectionState.SignalReconnecting
      }
      isListening={inCall}
      // Hides the button when the token can't publish audio
      onListeningChange={
        canPublishMicrophone
          ? (next) => {
              onListeningChange?.(next);
              setMicrophoneError(undefined);
              microphone.toggle(next).catch(handleMicrophoneError);
            }
          : undefined
      }
      isMicrophonePending={props.isMicrophonePending ?? microphone.pending}
      microphoneError={props.microphoneError ?? microphoneError}
    />
  );
}

/**
 * A text input for sending messages to an agent, with microphone and send buttons. Enter sends and
 * Shift+Enter adds a new line; on touch screens, Return adds a new line and the button sends. Pass
 * parts as children to change the layout: `AgentComposerField` holds `AgentComposerInput`,
 * `AgentComposerActions`, `AgentComposerMicrophone`, and `AgentComposerSubmit`.
 *
 * Use `data-disabled` to style the disabled state, `data-sending` while a message sends, and
 * `data-listening` while the microphone is on.
 *
 * Without `onSend`, it sends through the session's chat, so it must be inside `SessionProvider`.
 * With `pauseAgentAudio`, the microphone button starts and ends a call. Pass `onSend` to use it
 * anywhere, such as with your own transport or in tests.
 *
 * @extends ComponentProps<'form'>
 *
 * @example
 * ```tsx
 * <AgentComposer />
 *
 * <AgentComposer onSend={handleSend}>
 *   <AgentComposerField className="flex-col items-stretch rounded-lg border p-2">
 *     <AgentComposerInput placeholder="Ask anything" />
 *     <div className="flex items-center justify-between">
 *       <AgentComposerActions>{actions}</AgentComposerActions>
 *       <AgentComposerSubmit />
 *     </div>
 *   </AgentComposerField>
 * </AgentComposer>
 * ```
 */
export function AgentComposer({
  onMicrophoneError,
  pauseAgentAudio,
  ...props
}: AgentComposerProps) {
  // Switching between the two remounts the composer, so pick one for its lifetime
  if (props.onSend) {
    return <AgentComposerRoot {...props} onSend={props.onSend} />;
  }
  return (
    <SessionChatComposer
      {...props}
      onMicrophoneError={onMicrophoneError}
      pauseAgentAudio={pauseAgentAudio}
    />
  );
}

/**
 * Props for the AgentComposerField component.
 */
export interface AgentComposerFieldProps extends ComponentProps<'div'> {
  /**
   * Render as the child element instead of a `<div>`.
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * The visible text box that holds the input and buttons. Style it with a border or background.
 *
 * @extends ComponentProps<'div'>
 */
export function AgentComposerField({
  asChild = false,
  className,
  ...props
}: AgentComposerFieldProps) {
  const Comp = asChild ? Slot.Root : 'div';
  return (
    <Comp
      data-slot="agent-composer-field"
      className={cn('flex items-end gap-2', className)}
      {...props}
    />
  );
}

/**
 * Props for the AgentComposerInput component.
 */
export interface AgentComposerInputProps extends Omit<
  ComponentProps<'textarea'>,
  'value' | 'defaultValue'
> {
  /**
   * Whether Enter sends. When unset, Enter sends unless the device has a touch screen and no
   * mouse, where Return adds a new line like other messaging apps.
   */
  sendOnEnter?: boolean;
}

function prefersNewLineOnEnter() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
}

/**
 * The composer's text field. It grows with its content and takes all textarea props. Its
 * placeholder changes while the session connects, and while the microphone is on unless you pass
 * `placeholder`.
 *
 * @extends ComponentProps<'textarea'>
 */
export function AgentComposerInput({
  ref,
  disabled,
  className,
  onChange,
  onKeyDown,
  placeholder,
  sendOnEnter,
  readOnly,
  'aria-label': ariaLabel,
  ...props
}: AgentComposerInputProps) {
  const {
    value,
    setValue,
    submit,
    inputRef,
    labels,
    connecting,
    isListening,
    sending,
    disabled: composerDisabled,
  } = useAgentComposerContext('AgentComposerInput');

  const setRefs = useCallback(
    (node: HTMLTextAreaElement | null) => {
      inputRef.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [inputRef, ref],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    // Enter also confirms an input method editor's suggestion (Japanese, Chinese, and others).
    // Safari reports those keypresses with keyCode 229 rather than `isComposing`.
    const isComposing = event.nativeEvent.isComposing || event.keyCode === 229;
    if (event.key !== 'Enter' || event.shiftKey || isComposing) return;
    if (!(sendOnEnter ?? !prefersNewLineOnEnter())) return;
    event.preventDefault();
    // Go through the form so Enter and the send button share one path, including `onSubmit`
    const form = event.currentTarget.form;
    // Safari before 16 has no `requestSubmit`
    if (form && typeof form.requestSubmit === 'function') form.requestSubmit();
    else submit();
  };

  return (
    <textarea
      ref={setRefs}
      data-slot="agent-composer-input"
      rows={1}
      value={value}
      // A passed placeholder wins over "Listening…"
      placeholder={
        connecting
          ? labels.connecting
          : (placeholder ?? (isListening ? labels.listening : labels.placeholder))
      }
      aria-label={ariaLabel ?? labels.message}
      disabled={disabled || composerDisabled}
      // Locked while sending, but not disabled, so it keeps focus for the next message
      readOnly={readOnly || sending}
      aria-busy={sending || undefined}
      onChange={(event) => {
        onChange?.(event);
        setValue(event.target.value);
      }}
      onKeyDown={handleKeyDown}
      className={cn(
        'field-sizing-content max-h-16 min-h-8 flex-1 resize-none bg-transparent py-2 text-base [scrollbar-width:thin] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        className,
      )}
      {...props}
    />
  );
}

/**
 * Props for the AgentComposerActions component.
 */
export interface AgentComposerActionsProps extends ComponentProps<'div'> {
  /**
   * Render as the child element instead of a `<div>`.
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * A slot for extra controls beside the input, such as attachments or a voice mode switch.
 *
 * @extends ComponentProps<'div'>
 */
export function AgentComposerActions({
  asChild = false,
  className,
  ...props
}: AgentComposerActionsProps) {
  const Comp = asChild ? Slot.Root : 'div';
  return (
    <Comp
      data-slot="agent-composer-actions"
      className={cn('flex items-center gap-1', className)}
      {...props}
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

/**
 * Props for the AgentComposerSubmit component.
 */
export type AgentComposerSubmitProps = ComponentProps<typeof Button>;

/**
 * The composer's send button. It shows a spinner while a message sends. Pass children, or
 * `icons.send` and `icons.sending` to `AgentComposer`, to replace the icons.
 *
 * @extends ComponentProps<typeof Button>
 */
export function AgentComposerSubmit({
  disabled,
  variant,
  size = 'icon',
  className,
  children,
  title,
  'aria-label': ariaLabel,
  ...props
}: AgentComposerSubmitProps) {
  const { canSubmit, sending, labels, icons } = useAgentComposerContext('AgentComposerSubmit');

  const isDisabled = disabled || !canSubmit;
  const label = sending ? labels.sending : labels.send;

  return (
    <Button
      type="submit"
      data-slot="agent-composer-submit"
      size={size}
      disabled={isDisabled}
      variant={variant ?? (isDisabled ? 'secondary' : 'default')}
      aria-label={ariaLabel ?? label}
      aria-busy={sending || undefined}
      title={title ?? label}
      className={cn(
        // A 44px hit area around the 36px button
        "relative self-end after:absolute after:-inset-1 after:content-[''] disabled:cursor-not-allowed",
        className,
      )}
      {...props}
    >
      {children ?? (sending ? icons.sending : icons.send)}
    </Button>
  );
}

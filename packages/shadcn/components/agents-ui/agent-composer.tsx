'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  type TrackReferenceOrPlaceholder,
  useChat,
  useConnectionState,
  useMaybeSessionContext,
} from '@livekit/components-react';
import { ConnectionState, type LocalAudioTrack } from 'livekit-client';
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
import {
  AgentComposerContext,
  useAgentComposer,
  useAgentComposerContext,
  type AgentComposerCallOptions,
  type AgentComposerCallState,
  type AgentComposerIcons,
  type AgentComposerLabels,
  type UseAgentComposerProps,
} from '@/hooks/agents-ui/use-agent-composer';
import {
  AgentComposerMicrophone,
  PauseAgentAudio,
  useSessionMicrophone,
} from '@/components/agents-ui/agent-composer-microphone';
import { AgentComposerCall, useSessionCall } from '@/components/agents-ui/agent-composer-call';

export type {
  AgentComposerCallOptions,
  AgentComposerIcons,
  AgentComposerLabels,
} from '@/hooks/agents-ui/use-agent-composer';
export {
  AgentComposerMicrophone,
  type AgentComposerMicrophoneProps,
} from '@/components/agents-ui/agent-composer-microphone';

export {
  AgentComposerCall,
  type AgentComposerCallProps,
} from '@/components/agents-ui/agent-composer-call';

export const defaultAgentComposerLabels: AgentComposerLabels = {
  message: 'Message',
  placeholder: 'Message',
  listening: 'Listening…',
  connecting: 'Connecting…',
  send: 'Send message',
  sending: 'Sending…',
  microphone: 'Microphone',
  microphoneBlocked: 'Microphone blocked',
  microphoneBlockedHint: "Allow it in your browser's site settings.",
  microphoneNotFound: 'No microphone found',
  microphoneNotFoundHint: 'Connect one, then try again.',
  microphoneUnavailable: 'Microphone unavailable',
  microphoneUnavailableHint: 'Press to try again.',
  microphoneSelect: 'Choose microphone',
  startCall: 'Start call',
  endCall: 'End call',
  callFailed: "Couldn't start the call",
  callFailedHint: 'Press to try again.',
};

export const defaultAgentComposerIcons: AgentComposerIcons = {
  send: <SendHorizontal />,
  sending: (
    <LoaderIcon className="animate-spin motion-reduce:animate-[spin_1.5s_linear_infinite]" />
  ),
  microphone: <AudioLinesIcon />,
  microphoneError: <AudioLinesOffIcon />,
  startCall: <AudioLinesIcon />,
  endCall: <SquareIcon className="size-3 fill-current" />,
};

/** Fills in a default for each value that's missing or `undefined`, such as an untranslated label. */
function withDefaults<T extends object>(defaults: T, values: Partial<T> = {}): T {
  const defined = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  );
  return { ...defaults, ...defined };
}

/** `AgentComposerField`'s outline: a bordered box with a focus ring around the input. */
const OUTLINE_FIELD_CLASS_NAME = cn(
  'border-input rounded-lg border p-2 pl-3 transition-[color,box-shadow]',
  'has-[[data-slot=agent-composer-input]:focus-visible]:border-ring',
  'has-[[data-slot=agent-composer-input]:focus-visible]:ring-ring/50',
  'has-[[data-slot=agent-composer-input]:focus-visible]:ring-[3px]',
);

// `FormEvent` in older React types and `SubmitEvent` in newer ones
type FormSubmitEvent = Parameters<NonNullable<ComponentProps<'form'>['onSubmit']>>[0];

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
  /** Whether the microphone is on. Without `onSend`, it's always the session's microphone. */
  isListening?: boolean;
  /** Called when the microphone button is pressed. With `onSend`, pass it to show the button. */
  onListeningChange?: (isListening: boolean) => void;
  /** Whether the microphone is starting. Without `onSend`, it's set for you. */
  isMicrophonePending?: boolean;
  /** Why the microphone couldn't start, such as a `NotAllowedError`. Without `onSend`, it's set for you. */
  microphoneError?: unknown;
  /**
   * The microphone's track, which the button shows as live bars while listening. Without it, the
   * button shows a stop icon. Without `onSend`, it's set for you.
   */
  microphoneTrack?: LocalAudioTrack | TrackReferenceOrPlaceholder;
  /**
   * Called when the session's microphone can't start. Not used when you control the microphone
   * yourself, with `onSend` and `onListeningChange`.
   */
  onMicrophoneError?: (error: unknown) => void;
  /**
   * Plays the agent's audio only while the microphone is on. The session stays connected; to
   * start and end it, use `call`. Only used without `onSend`, and when the participant can publish
   * audio.
   */
  pauseAgentAudio?: boolean;
  /**
   * Adds a button that starts and ends the session as a call, and shows the microphone button only
   * during one. The composer must be inside `SessionProvider`. To start and end calls yourself, use
   * `onCallChange` instead.
   * @defaultValue false
   */
  call?: boolean;
  /** Whether a call is on, muted or not. Only used with `onCallChange`. */
  isInCall?: boolean;
  /**
   * Called with `true` to start a call and `false` to end it, instead of starting and ending the
   * session. Start with the microphone off when `options.microphone` is `false`. Shows the call button. Inside `SessionProvider`, the microphone button still controls
   * the session's microphone unless you pass `onSend` and `onListeningChange`.
   */
  onCallChange?: (isInCall: boolean, options: AgentComposerCallOptions) => void;
  /** Whether a call is starting. Only used with `onCallChange`. */
  isCallPending?: boolean;
  /** Why the call couldn't start. The call button's tooltip says so. Only used with `onCallChange`. */
  callError?: unknown;
  /** Called when the session can't start a call. Only used with `call`. */
  onCallError?: (error: unknown) => void;
  /**
   * More controls for a call, such as a camera and screen share. With these, the default layout
   * opens a second row during a call, which holds the microphone button and then these.
   */
  callControls?: ReactNode;
  /**
   * Shows the call's controls before a call too, such as to start it muted.
   * @defaultValue false
   */
  showControlsBeforeCall?: boolean;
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

/** Whether the next call starts with the microphone on. */
interface MicrophoneChoice {
  startsWithMicrophone?: boolean;
  onStartsWithMicrophoneChange?: (startsWithMicrophone: boolean) => void;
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
  microphoneTrack,
  onMicrophoneListError,
  isInCall,
  onCallChange,
  isCallPending,
  callError,
  callDisabled,
  callControls,
  showControlsBeforeCall,
  startsWithMicrophone,
  onStartsWithMicrophoneChange,
  placeholder,
  labels: labelsProp,
  icons: iconsProp,
  connecting = false,
  asChild = false,
  className,
  children,
  onSubmit,
  ...props
}: Omit<AgentComposerProps, 'onMicrophoneError' | 'pauseAgentAudio' | 'call' | 'onCallError'> &
  Pick<UseAgentComposerProps, 'onSend'> & {
    connecting?: boolean;
    onMicrophoneListError?: (error: Error) => void;
    callDisabled?: boolean;
  } & MicrophoneChoice) {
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
        microphoneTrack,
        onMicrophoneListError,
        isInCall,
        onCallChange,
        isCallPending,
        callError,
        callDisabled: callDisabled ?? disabled,
        showControlsBeforeCall,
        startsWithMicrophone,
        onStartsWithMicrophoneChange,
      }}
    >
      <Comp
        data-slot="agent-composer"
        data-disabled={composer.disabled ? '' : undefined}
        data-sending={composer.sending ? '' : undefined}
        data-listening={isListening ? '' : undefined}
        data-in-call={isInCall ? '' : undefined}
        onSubmit={handleSubmit}
        className={cn('flex flex-col gap-1.5 text-sm', className)}
        {...props}
      >
        {children ??
          (callControls ? (
            <AgentComposerCallField
              controls={
                <>
                  <AgentComposerMicrophone />
                  {callControls}
                </>
              }
            >
              <AgentComposerInput placeholder={isListening ? undefined : placeholder} />
            </AgentComposerCallField>
          ) : (
            <AgentComposerField variant="outline">
              <AgentComposerInput placeholder={isListening ? undefined : placeholder} />
              <AgentComposerMicrophone />
              <AgentComposerCall />
              <AgentComposerSubmit />
            </AgentComposerField>
          ))}
      </Comp>
    </AgentComposerContext.Provider>
  );
}

type SessionComposerProps = Omit<AgentComposerProps, 'call' | 'onCallError'> & MicrophoneChoice;

/** Whether the microphone is on, as the composer shows it: it can open before its call connects. */
function isListeningInCall(isListening: boolean, call: AgentComposerCallState) {
  return isListening && (!call.onCallChange || !!call.isInCall);
}

function SessionChatComposer({
  disabled,
  onListeningChange,
  onMicrophoneError,
  pauseAgentAudio,
  ...props
}: SessionComposerProps) {
  const { send } = useChat();
  const connectionState = useConnectionState();
  const microphone = useSessionMicrophone({
    onListeningChange,
    onMicrophoneError,
    callError: props.callError,
  });

  const handleSend = async (message: string) => {
    await send(message);
  };

  return (
    <>
      <AgentComposerRoot
        {...props}
        onSend={handleSend}
        disabled={disabled || connectionState !== ConnectionState.Connected}
        callDisabled={disabled ?? false}
        connecting={
          connectionState === ConnectionState.Connecting ||
          connectionState === ConnectionState.Reconnecting ||
          connectionState === ConnectionState.SignalReconnecting
        }
        isListening={isListeningInCall(microphone.isListening, props)}
        onListeningChange={microphone.onListeningChange}
        onMicrophoneListError={microphone.onMicrophoneListError}
        isMicrophonePending={props.isMicrophonePending ?? microphone.isMicrophonePending}
        microphoneError={props.microphoneError ?? microphone.microphoneError}
        microphoneTrack={props.microphoneTrack ?? microphone.microphoneTrack}
      />
      {/* Without a microphone button, a paused agent would stay silent */}
      {pauseAgentAudio && microphone.canPublishMicrophone && (
        <PauseAgentAudio isListening={microphone.isListening} />
      )}
    </>
  );
}

/** Sends with `onSend`, but uses the session's microphone during a call. */
function SessionMicrophoneComposer({
  onMicrophoneError,
  ...props
}: Omit<SessionComposerProps, 'pauseAgentAudio'> & Pick<UseAgentComposerProps, 'onSend'>) {
  const microphone = useSessionMicrophone({ onMicrophoneError, callError: props.callError });
  return (
    <AgentComposerRoot
      {...props}
      isListening={isListeningInCall(microphone.isListening, props)}
      onListeningChange={microphone.onListeningChange}
      onMicrophoneListError={microphone.onMicrophoneListError}
      isMicrophonePending={props.isMicrophonePending ?? microphone.isMicrophonePending}
      microphoneError={props.microphoneError ?? microphone.microphoneError}
      microphoneTrack={props.microphoneTrack ?? microphone.microphoneTrack}
    />
  );
}

/** Adds the call button. A component, so composers without one don't look for a session. */
function CallComposer({
  isInCall,
  onCallChange,
  isCallPending,
  callError,
  onCallError,
  pauseAgentAudio,
  onMicrophoneError,
  ...props
}: Omit<AgentComposerProps, 'call'>) {
  const session = useMaybeSessionContext();
  if (!onCallChange && !session) {
    throw new Error('AgentComposer with `call` must be used inside SessionProvider');
  }
  const sessionCall = useSessionCall(session, onCallError);
  const [startsWithMicrophone, setStartsWithMicrophone] = useState(true);
  const call = {
    ...(onCallChange ? { isInCall, onCallChange, isCallPending, callError } : sessionCall),
    startsWithMicrophone,
    onStartsWithMicrophoneChange: setStartsWithMicrophone,
  };
  const { onSend } = props;

  if (!onSend) {
    return (
      <SessionChatComposer
        {...props}
        {...call}
        onMicrophoneError={onMicrophoneError}
        pauseAgentAudio={pauseAgentAudio}
      />
    );
  }
  if (session && !props.onListeningChange) {
    return (
      <SessionMicrophoneComposer
        {...props}
        {...call}
        onSend={onSend}
        onMicrophoneError={onMicrophoneError}
      />
    );
  }
  return <AgentComposerRoot {...props} {...call} onSend={onSend} />;
}

/**
 * A text input for sending messages to an agent, with microphone and send buttons. Enter sends and
 * Shift+Enter adds a new line; on touch screens, Return adds a new line and the button sends. Pass
 * parts as children to change the layout: `AgentComposerField` holds `AgentComposerInput`,
 * `AgentComposerActions`, `AgentComposerMicrophone`, `AgentComposerCall`, and
 * `AgentComposerSubmit`. `AgentComposerCallField` is a field that opens a second row for a call.
 *
 * Use `data-disabled` to style the disabled state, `data-sending` while a message sends, and
 * `data-listening` while the microphone is on, and `data-in-call` during a call.
 *
 * Without `onSend`, it sends through the session's chat, so it must be inside `SessionProvider`.
 * Pass `onSend` to use it anywhere, such as with your own transport or in tests.
 *
 * With `call`, it can stay on screen for a whole call: a button starts and ends the session, and the
 * microphone button mutes without hanging up. `callControls` adds a second row that opens for the call,
 * and `AgentComposerCallField` lays it out in a custom composer. Pass `onCallChange` to start and end calls yourself.
 *
 * @extends ComponentProps<'form'>
 *
 * @example
 * ```tsx
 * <AgentComposer />
 *
 * <AgentComposer call />
 *
 * <AgentComposer call callControls={<CameraButton />} />
 *
 * <AgentComposer onSend={handleSend}>
 *   <AgentComposerField variant="outline" className="flex-col items-stretch">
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
  call = false,
  onCallError,
  ...props
}: AgentComposerProps) {
  // Switching between these remounts the composer, so pick one for its lifetime
  if (call || props.onCallChange) {
    return (
      <CallComposer
        {...props}
        onCallError={onCallError}
        onMicrophoneError={onMicrophoneError}
        pauseAgentAudio={pauseAgentAudio}
      />
    );
  }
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
   * `outline` adds the default layout's border, padding, and focus ring.
   * @defaultValue 'default'
   */
  variant?: 'default' | 'outline';
  /**
   * Render as the child element instead of a `<div>`.
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * The visible text box that holds the input and buttons. It has no border of its own unless
 * `variant` is `outline`.
 *
 * @extends ComponentProps<'div'>
 */
export function AgentComposerField({
  variant = 'default',
  asChild = false,
  className,
  ...props
}: AgentComposerFieldProps) {
  const Comp = asChild ? Slot.Root : 'div';
  return (
    <Comp
      data-slot="agent-composer-field"
      className={cn(
        'flex items-end gap-2',
        variant === 'outline' && OUTLINE_FIELD_CLASS_NAME,
        className,
      )}
      {...props}
    />
  );
}

/**
 * Props for the AgentComposerCallField component.
 */
export interface AgentComposerCallFieldProps extends Omit<AgentComposerFieldProps, 'asChild'> {
  /** The second row, such as `AgentComposerMicrophone` and a camera button. */
  controls: ReactNode;
  /**
   * The buttons at the bottom right, in both layouts.
   * @defaultValue `AgentComposerCall` and `AgentComposerSubmit`
   */
  actions?: ReactNode;
}

const CALL_FIELD_TRANSITION =
  'duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none';

/**
 * A text box that's one row before a call, then opens a second row for the call's controls. With
 * `showControlsBeforeCall` on `AgentComposer`, both rows always show. Pass `AgentComposerInput` as its
 * child. Use `data-expanded` to style it while the second row shows.
 *
 * @extends AgentComposerFieldProps
 *
 * @example
 * ```tsx
 * <AgentComposer call>
 *   <AgentComposerCallField controls={<AgentComposerMicrophone />}>
 *     <AgentComposerInput autoFocus />
 *   </AgentComposerCallField>
 * </AgentComposer>
 * ```
 */
export function AgentComposerCallField({
  controls,
  actions,
  variant = 'outline',
  className,
  style,
  children,
  ...props
}: AgentComposerCallFieldProps) {
  const { isInCall, onCallChange, showControlsBeforeCall } =
    useAgentComposerContext('AgentComposerCallField');
  const expanded = isInCall || showControlsBeforeCall || !onCallChange;
  const actionsRef = useRef<HTMLDivElement>(null);
  const [actionsWidth, setActionsWidth] = useState<number>();

  // The buttons stay at the bottom right as the field opens, so the text has to leave them room.
  // Their size differs between shadcn styles.
  useEffect(() => {
    const element = actionsRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setActionsWidth(element.offsetWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    // The same elements in both layouts, so the input keeps its text and focus
    <AgentComposerField
      variant={variant}
      data-expanded={expanded ? '' : undefined}
      className={cn('group/call-field relative block pl-2', className)}
      style={
        {
          '--actions-width': actionsWidth === undefined ? '5rem' : `${actionsWidth}px`,
          ...style,
        } as CSSProperties
      }
      {...props}
    >
      <div
        className={cn(
          'flex pr-[calc(var(--actions-width)+0.5rem)] pl-1 transition-[padding]',
          'group-data-expanded/call-field:pr-1',
          CALL_FIELD_TRANSITION,
        )}
      >
        {children}
      </div>
      <div
        inert={!expanded}
        className={cn(
          '-mx-1.5 grid grid-rows-[0fr] transition-[grid-template-rows,margin]',
          'group-data-expanded/call-field:-mb-1.5 group-data-expanded/call-field:grid-rows-[1fr]',
          CALL_FIELD_TRANSITION,
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div
            className={cn(
              // The padding keeps focus rings from being cut off
              'flex flex-wrap items-center gap-1 p-1.5 pr-[calc(var(--actions-width)+0.875rem)]',
              // Fades in as the row opens, but leaves at once, since the microphone button does
              'opacity-0 group-data-expanded/call-field:opacity-100',
              'group-data-expanded/call-field:transition-opacity group-data-expanded/call-field:delay-75',
              CALL_FIELD_TRANSITION,
            )}
          >
            {controls}
          </div>
        </div>
      </div>
      <AgentComposerActions ref={actionsRef} className="absolute right-2 bottom-2 gap-2">
        {actions ?? (
          <>
            <AgentComposerCall />
            <AgentComposerSubmit />
          </>
        )}
      </AgentComposerActions>
    </AgentComposerField>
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
        // A hit area 4px larger on each side
        "relative self-end after:absolute after:-inset-1 after:content-[''] disabled:cursor-not-allowed",
        className,
      )}
      {...props}
    >
      {children ?? (sending ? icons.sending : icons.send)}
    </Button>
  );
}

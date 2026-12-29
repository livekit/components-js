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
import { useChat, useConnectionState } from '@livekit/components-react';
import { ConnectionState } from 'livekit-client';
import { CircleAlertIcon, LoaderIcon, SendHorizontal } from 'lucide-react';
import { Slot } from 'radix-ui';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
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
  /** The input's placeholder while the session connects. */
  connecting: string;
  /** The send button's tooltip and accessible name. */
  send: string;
  /** The send button's tooltip and accessible name while a message sends. */
  sending: string;
  /** What the send button says when a message didn't send. */
  sendFailed: string;
  /** What to do about it. */
  sendFailedHint: string;
}

export const defaultAgentComposerLabels: AgentComposerLabels = {
  message: 'Message',
  placeholder: 'Message',
  connecting: 'Connecting…',
  send: 'Send message',
  sending: 'Sending…',
  sendFailed: 'Message not sent',
  sendFailedHint: 'Press to try again.',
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
}

export const defaultAgentComposerIcons: AgentComposerIcons = {
  send: <SendHorizontal />,
  sending: (
    <LoaderIcon className="animate-spin motion-reduce:animate-[spin_1.5s_linear_infinite]" />
  ),
};

/** Fills in defaults for any icon that's missing or `undefined`. */
function withDefaultIcons(icons: Partial<AgentComposerIcons> = {}): AgentComposerIcons {
  return {
    send: icons.send ?? defaultAgentComposerIcons.send,
    sending: icons.sending ?? defaultAgentComposerIcons.sending,
  };
}

/** Fills in defaults for any label that's missing or `undefined`, such as an untranslated one. */
function withDefaultLabels(labels: Partial<AgentComposerLabels> = {}): AgentComposerLabels {
  return {
    message: labels.message ?? defaultAgentComposerLabels.message,
    placeholder: labels.placeholder ?? defaultAgentComposerLabels.placeholder,
    connecting: labels.connecting ?? defaultAgentComposerLabels.connecting,
    send: labels.send ?? defaultAgentComposerLabels.send,
    sending: labels.sending ?? defaultAgentComposerLabels.sending,
    sendFailed: labels.sendFailed ?? defaultAgentComposerLabels.sendFailed,
    sendFailedHint: labels.sendFailedHint ?? defaultAgentComposerLabels.sendFailedHint,
  };
}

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
  showError: boolean;
  connecting: boolean;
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
  /** Placeholder text for the default layout's input. Defaults to `labels.placeholder`. */
  placeholder?: string;
  /** Text the composer shows and announces. */
  labels?: Partial<AgentComposerLabels>;
  /** Icons the composer's buttons show. */
  icons?: Partial<AgentComposerIcons>;
  /**
   * Whether the send button says when a message didn't send, with a tooltip and a badge. Turn it off
   * to show your own message with `onError`.
   * @defaultValue true
   */
  showError?: boolean;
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
  placeholder,
  labels: labelsProp,
  icons: iconsProp,
  showError = true,
  connecting = false,
  asChild = false,
  className,
  children,
  onSubmit,
  ...props
}: AgentComposerProps & Pick<UseAgentComposerProps, 'onSend'> & { connecting?: boolean }) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composer = useAgentComposer({
    onSend,
    value,
    defaultValue,
    onValueChange,
    disabled,
    onError,
  });
  const labels = withDefaultLabels(labelsProp);
  const icons = withDefaultIcons(iconsProp);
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
        showError,
        connecting,
      }}
    >
      <Comp
        data-slot="agent-composer"
        data-disabled={composer.disabled ? '' : undefined}
        data-sending={composer.sending ? '' : undefined}
        onSubmit={handleSubmit}
        className={cn('flex flex-col gap-1.5 text-sm', className)}
        {...props}
      >
        {children ?? (
          <AgentComposerField className={DEFAULT_FIELD_CLASS_NAME}>
            <AgentComposerInput placeholder={placeholder} />
            <AgentComposerSubmit />
          </AgentComposerField>
        )}
      </Comp>
    </AgentComposerContext.Provider>
  );
}

function SessionChatComposer({ disabled, ...props }: AgentComposerProps) {
  const { send } = useChat();
  const connectionState = useConnectionState();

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
    />
  );
}

/**
 * A text input for sending messages to an agent, with a send button. Enter sends and Shift+Enter
 * adds a new line; on touch screens, Return adds a new line and the button sends. Pass parts as
 * children to change the layout: `AgentComposerField` holds `AgentComposerInput`,
 * `AgentComposerSubmit`, and any buttons that change the message, such as one that adds an emoji.
 *
 * It only writes and sends text. For microphone, camera, and call controls, use `AgentControlBar`.
 *
 * Use `data-disabled` to style the disabled state and `data-sending` while a message sends.
 *
 * Without `onSend`, it sends through the session's chat, so it must be inside `SessionProvider`.
 * Pass `onSend` to use it anywhere, such as with your own transport or in tests.
 *
 * @extends ComponentProps<'form'>
 *
 * @example
 * ```tsx
 * <AgentComposer />
 *
 * <AgentComposer onSend={handleSend}>
 *   <AgentComposerField className="rounded-lg border p-2">
 *     <EmojiButton />
 *     <AgentComposerInput placeholder="Ask anything" />
 *     <AgentComposerSubmit />
 *   </AgentComposerField>
 * </AgentComposer>
 * ```
 */
export function AgentComposer(props: AgentComposerProps) {
  // Switching between the two remounts the composer, so pick one for its lifetime
  if (props.onSend) {
    return <AgentComposerRoot {...props} onSend={props.onSend} />;
  }
  return <SessionChatComposer {...props} />;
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
 * placeholder changes while the session connects.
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
      placeholder={connecting ? labels.connecting : (placeholder ?? labels.placeholder)}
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
 * Props for the AgentComposerSubmit component.
 */
export type AgentComposerSubmitProps = ComponentProps<typeof Button>;

/**
 * The composer's send button. It shows a spinner while a message sends, and a tooltip and a badge if
 * it didn't send. Pass children, or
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
  const { canSubmit, sending, sendError, showError, labels, icons } =
    useAgentComposerContext('AgentComposerSubmit');
  const hasError = showError && sendError != null;
  const [tooltipOpen, setTooltipOpen] = useState(false);
  // Opens with the error, since tooltips don't open on touch or while the input has focus
  useEffect(() => setTooltipOpen(hasError), [hasError]);

  const isDisabled = disabled || !canSubmit;
  const label = sending ? labels.sending : labels.send;

  // The tooltip stays mounted so the button isn't replaced when an error comes or goes
  return (
    <TooltipProvider delayDuration={0}>
      <Tooltip open={hasError && tooltipOpen} onOpenChange={setTooltipOpen}>
        <TooltipTrigger asChild>
          <Button
            type="submit"
            data-slot="agent-composer-submit"
            data-error={hasError ? '' : undefined}
            size={size}
            disabled={isDisabled}
            variant={variant ?? (isDisabled ? 'secondary' : 'default')}
            aria-label={ariaLabel ?? label}
            aria-busy={sending || undefined}
            title={hasError ? undefined : (title ?? label)}
            className={cn(
              // A 44px hit area around the 36px button
              "relative self-end after:absolute after:-inset-1 after:content-[''] disabled:cursor-not-allowed",
              // The same gray as the buttons around it, with a dimmer icon
              isDisabled && !variant && 'text-muted-foreground disabled:opacity-100',
              className,
            )}
            {...props}
          >
            {children ?? (sending ? icons.sending : icons.send)}
            {hasError && (
              <CircleAlertIcon
                aria-hidden
                className="fill-destructive text-background absolute -top-1.5 -right-1.5 z-10 size-4!"
              />
            )}
          </Button>
        </TooltipTrigger>
        {hasError && (
          <TooltipContent className="flex max-w-72 flex-col gap-0.5">
            <span className="font-medium">{labels.sendFailed}</span>
            <span>{labels.sendFailedHint}</span>
          </TooltipContent>
        )}
      </Tooltip>
      <span role="status" className="sr-only">
        {hasError ? `${labels.sendFailed}. ${labels.sendFailedHint}` : ''}
      </span>
    </TooltipProvider>
  );
}

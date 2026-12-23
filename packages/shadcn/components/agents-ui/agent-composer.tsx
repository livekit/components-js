'use client';

import {
  createContext,
  useCallback,
  useContext,
  useRef,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useChat, useConnectionState } from '@livekit/components-react';
import { ConnectionState } from 'livekit-client';
import {
  FileIcon,
  ImageIcon,
  LoaderIcon,
  PaperclipIcon,
  SendHorizontal,
  XIcon,
} from 'lucide-react';
import { Slot } from 'radix-ui';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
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
  /** The attach button's tooltip and accessible name. */
  attach: string;
  /** The accessible name of the list of attached files. */
  attachments: string;
  /** What screen readers hear when the number of attached files changes. */
  attachedCount: (count: number) => string;
  /** The accessible name of the button that removes a file. Gets the file's name. */
  removeAttachment: (name: string) => string;
}

export const defaultAgentComposerLabels: AgentComposerLabels = {
  message: 'Message',
  placeholder: 'Message',
  connecting: 'Connecting…',
  send: 'Send message',
  sending: 'Sending…',
  attach: 'Attach files',
  attachments: 'Attached files',
  attachedCount: (count) => `${count} ${count === 1 ? 'file' : 'files'} attached`,
  removeAttachment: (name) => `Remove ${name}`,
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
  /** The attach button. */
  attach: ReactNode;
}

export const defaultAgentComposerIcons: AgentComposerIcons = {
  send: <SendHorizontal />,
  sending: (
    <LoaderIcon className="animate-spin motion-reduce:animate-[spin_1.5s_linear_infinite]" />
  ),
  attach: <PaperclipIcon />,
};

/** Fills in defaults for any icon that's missing or `undefined`. */
function withDefaultIcons(icons: Partial<AgentComposerIcons> = {}): AgentComposerIcons {
  return {
    send: icons.send ?? defaultAgentComposerIcons.send,
    sending: icons.sending ?? defaultAgentComposerIcons.sending,
    attach: icons.attach ?? defaultAgentComposerIcons.attach,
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
    attach: labels.attach ?? defaultAgentComposerLabels.attach,
    attachments: labels.attachments ?? defaultAgentComposerLabels.attachments,
    attachedCount: labels.attachedCount ?? defaultAgentComposerLabels.attachedCount,
    removeAttachment: labels.removeAttachment ?? defaultAgentComposerLabels.removeAttachment,
  };
}

/** The default layout's field: a bordered box with a focus ring around the input. */
const DEFAULT_FIELD_CLASS_NAME = cn(
  // Wraps so attached files get their own line
  'border-input flex-wrap rounded-lg border p-2 pl-3 transition-[color,box-shadow]',
  'has-[[data-slot=agent-composer-attach]]:pl-2',
  'has-[[data-slot=agent-composer-input]:focus-visible]:border-ring',
  'has-[[data-slot=agent-composer-input]:focus-visible]:ring-ring/50',
  'has-[[data-slot=agent-composer-input]:focus-visible]:ring-[3px]',
);

interface AgentComposerContextValue extends UseAgentComposerReturn {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  labels: AgentComposerLabels;
  icons: AgentComposerIcons;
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
  /**
   * Adds an attach button to the default layout, and shows attached files above the text. Pass
   * file types to limit what the picker offers, such as `image/*`. With your own layout, use
   * `AgentComposerAttach` and `AgentComposerAttachments` instead.
   *
   * An agent only gets the text by default. To read the files, handle byte streams on the
   * `lk.chat` topic in your agent: https://docs.livekit.io/agents/multimodality/vision/images/
   * @defaultValue false
   */
  acceptAttachments?: boolean | string;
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
  placeholder,
  acceptAttachments = false,
  labels: labelsProp,
  icons: iconsProp,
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
            {acceptAttachments && (
              <>
                <AgentComposerAttachments className="basis-full" />
                <AgentComposerAttach
                  accept={acceptAttachments === true ? undefined : acceptAttachments}
                />
              </>
            )}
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

  const handleSend: UseAgentComposerProps['onSend'] = async (message, options) => {
    await (options ? send(message, options) : send(message));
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
 * `acceptAttachments` adds a button that attaches files.
 *
 * It only writes and sends messages. For microphone, camera, and call controls, use `AgentControlBar`.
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
 * <AgentComposer acceptAttachments=".pdf,.txt" />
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
        'field-sizing-content max-h-16 min-h-8 min-w-0 flex-1 resize-none bg-transparent py-2 text-base [scrollbar-width:thin] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        className,
      )}
      {...props}
    />
  );
}

/**
 * Props for the AgentComposerAttach component.
 */
export interface AgentComposerAttachProps extends ComponentProps<typeof Button> {
  /** The file types the picker offers, such as `image/*`. Defaults to any. */
  accept?: string;
  /**
   * Whether several files can be picked at once.
   * @defaultValue true
   */
  multiple?: boolean;
}

/**
 * A button that opens the file picker and attaches files to the message. Show them with
 * `AgentComposerAttachments`.
 *
 * @extends ComponentProps<typeof Button>
 */
export function AgentComposerAttach({
  accept,
  multiple = true,
  disabled,
  variant = 'secondary',
  size = 'icon',
  className,
  children,
  title,
  onClick,
  'aria-label': ariaLabel,
  ...props
}: AgentComposerAttachProps) {
  const {
    attachments,
    addAttachments,
    sending,
    labels,
    icons,
    disabled: composerDisabled,
  } = useAgentComposerContext('AgentComposerAttach');
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="relative flex shrink-0 self-end">
      <Button
        type="button"
        data-slot="agent-composer-attach"
        size={size}
        variant={variant}
        disabled={disabled || composerDisabled || sending}
        aria-label={ariaLabel ?? labels.attach}
        title={title ?? labels.attach}
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented) fileInputRef.current?.click();
        }}
        className={cn(variant === 'secondary' && 'hover:bg-foreground/10', className)}
        {...props}
      >
        {children ?? icons.attach}
      </Button>
      <input
        ref={fileInputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        onChange={(event) => {
          addAttachments(event.target.files ?? []);
          // So picking the same file again still counts as a change
          event.target.value = '';
        }}
      />
      <span role="status" className="sr-only">
        {attachments.length > 0 && labels.attachedCount(attachments.length)}
      </span>
    </div>
  );
}

/**
 * The files attached to the message, each with a button to remove it. Renders nothing without any.
 *
 * @extends ComponentProps<'ul'>
 */
export function AgentComposerAttachments({ className, ...props }: ComponentProps<'ul'>) {
  const { attachments, removeAttachment, sending, labels, inputRef } = useAgentComposerContext(
    'AgentComposerAttachments',
  );
  if (attachments.length === 0) return null;

  return (
    <ul
      // Safari drops list semantics without it
      role="list"
      data-slot="agent-composer-attachments"
      aria-label={labels.attachments}
      className={cn(
        'flex max-h-20 min-w-0 flex-wrap gap-1 overflow-y-auto [scrollbar-width:thin]',
        className,
      )}
      {...props}
    >
      {attachments.map((file, index) => (
        <li
          key={index}
          className="bg-secondary flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md pl-2 text-xs [&_svg]:size-3.5 [&_svg]:shrink-0"
        >
          {file.type.startsWith('image/') ? <ImageIcon /> : <FileIcon />}
          <span title={file.name} className="max-w-40 truncate">
            {file.name}
          </span>
          <button
            type="button"
            aria-label={labels.removeAttachment(file.name)}
            disabled={sending}
            onClick={() => {
              removeAttachment(file);
              // The button is gone, so its focus would be lost
              inputRef.current?.focus();
            }}
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex size-7 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-inset disabled:opacity-50"
          >
            <XIcon />
          </button>
        </li>
      ))}
    </ul>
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
        // The same gray as the buttons around it, with a dimmer icon
        isDisabled && !variant && 'text-muted-foreground disabled:opacity-100',
        className,
      )}
      {...props}
    >
      {children ?? (sending ? icons.sending : icons.send)}
    </Button>
  );
}

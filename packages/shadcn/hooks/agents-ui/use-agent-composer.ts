import { useCallback, useState } from 'react';

/** What goes with a message besides its text. The session's chat `send` takes the same shape. */
export interface AgentComposerSendOptions {
  /** The attached files, in the order they were added. */
  attachments: File[];
}

export interface UseAgentComposerProps {
  /**
   * Sends the message. The text stays in the composer, which can't send again until this finishes.
   * It clears when this resolves and stays when it rejects, and `onError` is called. Attached files
   * work the same way. `options` is only passed with files, and then `message` can be empty.
   */
  onSend: (message: string, options?: AgentComposerSendOptions) => void | Promise<void>;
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
  /** The files to send with the message. */
  attachments: File[];
  addAttachments: (files: Iterable<File>) => void;
  removeAttachment: (file: File) => void;
  /** Sends the current text and files, if `canSubmit` is true, and clears them once they're sent. */
  submit: () => void;
  /** Whether there's text or a file, and it can be sent. */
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
  const [attachments, setAttachments] = useState<File[]>([]);
  const [sending, setSending] = useState(false);

  const setValue = useCallback(
    (next: string) => {
      if (!isControlled) setUncontrolledValue(next);
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  const addAttachments = useCallback((files: Iterable<File>) => {
    // Copy now: resetting a file input empties its `FileList`, maybe before React runs the update
    const added = [...files];
    setAttachments((previous) => [...previous, ...added]);
  }, []);

  const removeAttachment = useCallback((file: File) => {
    setAttachments((previous) => previous.filter((attachment) => attachment !== file));
  }, []);

  const message = value.trim();
  const hasAttachments = attachments.length > 0;
  const canSubmit = !disabled && !sending && (message.length > 0 || hasAttachments);

  const submit = useCallback(() => {
    if (!canSubmit) return;

    setSending(true);
    Promise.resolve()
      .then(() => (hasAttachments ? onSend(message, { attachments }) : onSend(message)))
      .then(
        () => {
          setValue('');
          setAttachments([]);
        },
        (error: unknown) => onError?.(error),
      )
      .finally(() => setSending(false));
  }, [canSubmit, message, hasAttachments, attachments, onSend, onError, setValue]);

  return {
    value,
    setValue,
    attachments,
    addAttachments,
    removeAttachment,
    submit,
    canSubmit,
    sending,
    disabled,
  };
}

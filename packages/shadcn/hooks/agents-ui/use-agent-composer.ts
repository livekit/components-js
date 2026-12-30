import { useCallback, useState } from 'react';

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
  /** Why the last message didn't send. Cleared when the text changes or sends again. */
  sendError?: unknown;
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
  const [sendError, setSendError] = useState<unknown>();

  const setValue = useCallback(
    (next: string) => {
      setSendError(undefined);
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
    setSendError(undefined);
    Promise.resolve()
      .then(() => onSend(message))
      .then(
        () => setValue(''),
        (error: unknown) => {
          // `onSend` can reject with nothing, which is still an error
          setSendError(error ?? new Error('Message not sent'));
          onError?.(error);
        },
      )
      .finally(() => setSending(false));
  }, [canSubmit, message, onSend, onError, setValue]);

  return { value, setValue, submit, canSubmit, sending, sendError, disabled };
}

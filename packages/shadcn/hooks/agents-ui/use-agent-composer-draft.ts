import { useCallback, useLayoutEffect, useRef, useState } from 'react';

export interface UseAgentComposerDraftReturn {
  /** The draft, to pass to `AgentComposer` as `value`. */
  value: string;
  /** Saves the draft, to pass to `AgentComposer` as `onValueChange`. */
  onValueChange: (value: string) => void;
}

function readDraft(key: string) {
  try {
    return window.sessionStorage.getItem(key) ?? '';
  } catch {
    // Storage can be unavailable, such as when the browser blocks it
    return '';
  }
}

function writeDraft(key: string, value: string) {
  try {
    if (value) window.sessionStorage.setItem(key, value);
    else window.sessionStorage.removeItem(key);
  } catch {
    // Drafts are a convenience, so a failed write is fine to skip
  }
}

/**
 * Keeps unsent text in session storage, so it survives the composer closing or the page
 * reloading. Spread the result into `AgentComposer`. The draft clears once the message sends, and
 * stays if sending fails.
 *
 * Use a key per conversation. A new key loads that conversation's draft. The draft loads after
 * mount, so the first render matches server-rendered HTML.
 *
 * @example
 * ```tsx
 * const draft = useAgentComposerDraft(`draft:${conversationId}`);
 *
 * <AgentComposer {...draft} />
 * ```
 */
export function useAgentComposerDraft(key: string): UseAgentComposerDraftReturn {
  const [value, setValue] = useState('');
  const currentKeyRef = useRef(key);

  // A layout effect, so a reload doesn't paint an empty field before the draft
  useLayoutEffect(() => {
    currentKeyRef.current = key;
    setValue(readDraft(key));
  }, [key]);

  const onValueChange = useCallback(
    (next: string) => {
      writeDraft(key, next);
      // A send that started under an earlier key finishes by clearing that key's draft. The field
      // now shows the current key's draft, so it stays.
      if (key === currentKeyRef.current) setValue(next);
    },
    [key],
  );

  return { value, onValueChange };
}

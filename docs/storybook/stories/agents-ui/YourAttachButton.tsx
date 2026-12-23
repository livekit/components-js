import React, { useRef } from 'react';
import { PaperclipIcon } from 'lucide-react';
import { useAgentComposerAttachments } from '@livekit/agents-ui';

/** A stand-in for your own attach button, dashed to set it apart from the kit's. */
export function YourAttachButton() {
  const { addAttachments, disabled } = useAgentComposerAttachments();
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <button
        type="button"
        aria-label="Your attach button"
        title="Your attach button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        className="text-muted-foreground hover:text-foreground border-muted-foreground/60 focus-visible:ring-ring/50 flex size-9 shrink-0 items-center justify-center self-end rounded-md border border-dashed outline-none focus-visible:ring-[3px] disabled:opacity-50"
      >
        <PaperclipIcon className="size-4" />
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          addAttachments(event.target.files ?? []);
          // So picking the same file again still counts as a change
          event.target.value = '';
        }}
      />
    </>
  );
}

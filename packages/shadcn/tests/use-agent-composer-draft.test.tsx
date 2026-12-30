import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AgentComposer } from '@/components/agents-ui/agent-composer';
import { useAgentComposerDraft } from '@/hooks/agents-ui/use-agent-composer-draft';

vi.mock('@livekit/components-react', () => ({
  useChat: () => ({ send: vi.fn() }),
  useConnectionState: () => 'connected',
}));

function DraftComposer({
  draftKey,
  onSend = vi.fn(),
  onError,
}: {
  draftKey: string;
  onSend?: (message: string) => void | Promise<void>;
  onError?: (error: unknown) => void;
}) {
  const draft = useAgentComposerDraft(draftKey);
  return <AgentComposer {...draft} onSend={onSend} onError={onError} />;
}

const getInput = () => screen.getByRole('textbox', { name: 'Message' });

describe('useAgentComposerDraft', () => {
  afterEach(() => {
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('keeps unsent text across remounts', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<DraftComposer draftKey="thread-1" />);
    await user.type(getInput(), 'Half a thought');
    unmount();

    render(<DraftComposer draftKey="thread-1" />);
    expect(getInput()).toHaveValue('Half a thought');
  });

  it('clears the draft once the message sends', async () => {
    const user = userEvent.setup();
    render(<DraftComposer draftKey="thread-1" />);

    await user.type(getInput(), 'Hello{Enter}');

    await waitFor(() => expect(getInput()).toHaveValue(''));
    expect(window.sessionStorage.getItem('thread-1')).toBeNull();
  });

  it('keeps the draft when sending fails', async () => {
    const user = userEvent.setup();
    const onError = vi.fn();
    render(
      <DraftComposer
        draftKey="thread-1"
        onSend={() => Promise.reject(new Error('offline'))}
        onError={onError}
      />,
    );

    await user.type(getInput(), 'Hello{Enter}');

    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(getInput()).toHaveValue('Hello');
    expect(window.sessionStorage.getItem('thread-1')).toBe('Hello');
  });

  it('loads the draft for a new key', async () => {
    const user = userEvent.setup();
    window.sessionStorage.setItem('thread-2', 'For thread two');
    const { rerender } = render(<DraftComposer draftKey="thread-1" />);
    await user.type(getInput(), 'For thread one');

    rerender(<DraftComposer draftKey="thread-2" />);
    expect(getInput()).toHaveValue('For thread two');

    rerender(<DraftComposer draftKey="thread-3" />);
    expect(getInput()).toHaveValue('');

    rerender(<DraftComposer draftKey="thread-1" />);
    expect(getInput()).toHaveValue('For thread one');
  });

  it("keeps the new key's draft when a send under the old key finishes", async () => {
    const user = userEvent.setup();
    window.sessionStorage.setItem('thread-2', 'For thread two');
    let finishSend!: () => void;
    const onSend = () =>
      new Promise<void>((resolve) => {
        finishSend = resolve;
      });
    const { rerender } = render(<DraftComposer draftKey="thread-1" onSend={onSend} />);
    await user.type(getInput(), 'Hello{Enter}');

    rerender(<DraftComposer draftKey="thread-2" onSend={onSend} />);
    await act(async () => finishSend());

    expect(getInput()).toHaveValue('For thread two');
    expect(window.sessionStorage.getItem('thread-1')).toBeNull();
    expect(window.sessionStorage.getItem('thread-2')).toBe('For thread two');
  });

  it('still types when storage is unavailable', async () => {
    const user = userEvent.setup();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(<DraftComposer draftKey="thread-1" />);

    await user.type(getInput(), 'Hello');

    expect(getInput()).toHaveValue('Hello');
  });
});

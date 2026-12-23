import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, screen, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectionState } from 'livekit-client';
import {
  AgentComposer,
  AgentComposerAttachments,
  AgentComposerField,
  AgentComposerInput,
  AgentComposerSubmit,
  useAgentComposerAttachments,
} from '@/components/agents-ui/agent-composer';
import { useAgentComposer } from '@/hooks/agents-ui/use-agent-composer';

const sendMock = vi.fn();
let connectionState = ConnectionState.Connected;

vi.mock('@livekit/components-react', () => ({
  useChat: () => ({ send: sendMock }),
  useConnectionState: () => connectionState,
}));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const getInput = () => screen.getByRole('textbox', { name: 'Message' });
const getSubmit = () => screen.getByRole('button', { name: 'Send message' });
const getForm = () => getInput().closest('form')!;

describe('AgentComposer', () => {
  beforeEach(() => {
    sendMock.mockReset();
    connectionState = ConnectionState.Connected;
  });

  it('renders a labeled input and send button by default', () => {
    render(<AgentComposer onSend={vi.fn()} />);
    expect(getInput()).toBeInTheDocument();
    expect(getSubmit()).toBeDisabled();
  });

  it('sends the trimmed message on Enter and clears the input', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<AgentComposer onSend={onSend} />);

    await user.type(getInput(), '  Hello  {Enter}');

    expect(onSend).toHaveBeenCalledWith('Hello');
    await waitFor(() => expect(getInput()).toHaveValue(''));
  });

  it('calls onSubmit when sending with Enter or the send button', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AgentComposer onSend={vi.fn()} onSubmit={onSubmit} />);

    await user.type(getInput(), 'First{Enter}');
    await user.type(getInput(), 'Second');
    await user.click(getSubmit());

    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('adds a new line on Shift+Enter', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<AgentComposer onSend={onSend} />);

    await user.type(getInput(), 'Line one{Shift>}{Enter}{/Shift}Line two');

    expect(onSend).not.toHaveBeenCalled();
    expect(getInput()).toHaveValue('Line one\nLine two');
  });

  it('does not send on Enter while an input method editor is composing', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<AgentComposer onSend={onSend} />);

    await user.type(getInput(), 'にほん');
    fireEvent.keyDown(getInput(), { key: 'Enter', isComposing: true });
    fireEvent.keyDown(getInput(), { key: 'Enter', keyCode: 229 });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('keeps focus in the input after clicking send', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<AgentComposer onSend={onSend} />);

    await user.type(getInput(), 'Hello');
    await user.click(getSubmit());

    expect(onSend).toHaveBeenCalledWith('Hello');
    expect(getInput()).toHaveFocus();
  });

  it('locks the input until the message sends', async () => {
    const user = userEvent.setup();
    const pending = deferred();
    const onSend = vi.fn(() => pending.promise);
    render(<AgentComposer onSend={onSend} />);

    await user.type(getInput(), 'First{Enter}');
    expect(getInput()).toHaveAttribute('readonly');
    expect(getInput()).toHaveFocus();
    const sendingButton = screen.getByRole('button', { name: 'Sending…' });
    expect(sendingButton).toBeDisabled();
    expect(sendingButton).toHaveAttribute('aria-busy', 'true');
    await user.type(getInput(), 'Second{Enter}');
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(getInput()).toHaveValue('First');

    await act(async () => pending.resolve());
    expect(getInput()).toHaveValue('');
    expect(getInput()).not.toHaveAttribute('readonly');
  });

  it('keeps the message and reports the error when sending fails', async () => {
    const user = userEvent.setup();
    const error = new Error('Network error');
    const onError = vi.fn();
    render(<AgentComposer onSend={() => Promise.reject(error)} onError={onError} />);

    await user.type(getInput(), 'Hello{Enter}');

    await waitFor(() => expect(onError).toHaveBeenCalledWith(error));
    await waitFor(() => expect(getInput()).not.toHaveAttribute('readonly'));
    expect(getInput()).toHaveValue('Hello');
  });

  it('leaves a controlled value alone when sending fails', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const onError = vi.fn();
    render(
      <AgentComposer
        value="Hello"
        onValueChange={onValueChange}
        onSend={() => Promise.reject(new Error('Network error'))}
        onError={onError}
      />,
    );

    await user.type(getInput(), '{Enter}');

    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('reports errors that onSend throws synchronously', async () => {
    const user = userEvent.setup();
    const error = new Error('Not connected');
    const onError = vi.fn();
    render(
      <AgentComposer
        onSend={() => {
          throw error;
        }}
        onError={onError}
      />,
    );

    await user.type(getInput(), 'Hello{Enter}');

    await waitFor(() => expect(onError).toHaveBeenCalledWith(error));
  });

  it('supports a controlled value', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<AgentComposer onSend={vi.fn()} value="Draft" onValueChange={onValueChange} />);

    expect(getInput()).toHaveValue('Draft');
    await user.type(getInput(), '!');
    expect(onValueChange).toHaveBeenCalledWith('Draft!');
  });

  it('does not send when disabled', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<AgentComposer onSend={onSend} defaultValue="Hello" disabled />);

    expect(getInput()).toBeDisabled();
    expect(getForm()).toHaveAttribute('data-disabled');
    fireEvent.keyDown(getInput(), { key: 'Enter' });
    await user.click(getSubmit());

    expect(onSend).not.toHaveBeenCalled();
  });

  it('shows a placeholder by default', () => {
    render(<AgentComposer onSend={vi.fn()} />);

    expect(getInput()).toHaveAttribute('placeholder', 'Message');
  });

  it('renders custom parts and actions', () => {
    render(
      <AgentComposer onSend={vi.fn()}>
        <AgentComposerField>
          <AgentComposerInput placeholder="Ask anything" aria-label="Ask the agent" />
          <button type="button">Attach</button>
          <AgentComposerSubmit aria-label="Send">Go</AgentComposerSubmit>
        </AgentComposerField>
      </AgentComposer>,
    );

    expect(screen.getByRole('textbox', { name: 'Ask the agent' })).toHaveAttribute(
      'placeholder',
      'Ask anything',
    );
    expect(screen.getByRole('button', { name: 'Attach' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toHaveTextContent('Go');
  });

  describe('without onSend', () => {
    it("sends through the session's chat", async () => {
      const user = userEvent.setup();
      render(<AgentComposer />);

      await user.type(getInput(), 'Hello{Enter}');

      expect(sendMock).toHaveBeenCalledWith('Hello');
    });

    it('is disabled until the session connects', () => {
      connectionState = ConnectionState.Connecting;
      render(<AgentComposer />);

      expect(getInput()).toBeDisabled();
      expect(getSubmit()).toBeDisabled();
    });
  });

  describe('Enter on touch screens', () => {
    const originalMatchMedia = window.matchMedia;
    const useCoarsePointer = () => {
      window.matchMedia = vi.fn((query: string) => ({
        matches: query === '(pointer: coarse)',
        media: query,
      })) as unknown as typeof window.matchMedia;
    };

    afterEach(() => {
      window.matchMedia = originalMatchMedia;
    });

    it('adds a new line instead of sending', async () => {
      useCoarsePointer();
      const user = userEvent.setup();
      const onSend = vi.fn();
      render(<AgentComposer onSend={onSend} />);

      await user.type(getInput(), 'One{Enter}Two');

      expect(onSend).not.toHaveBeenCalled();
      expect(getInput()).toHaveValue('One\nTwo');
    });

    it('sends when sendOnEnter is set', async () => {
      useCoarsePointer();
      const user = userEvent.setup();
      const onSend = vi.fn();
      render(
        <AgentComposer onSend={onSend}>
          <AgentComposerInput sendOnEnter />
        </AgentComposer>,
      );

      await user.type(getInput(), 'Hello{Enter}');

      await waitFor(() => expect(onSend).toHaveBeenCalledWith('Hello'));
    });
  });

  it('uses custom labels', () => {
    render(
      <AgentComposer
        onSend={vi.fn()}
        labels={{
          message: 'Mensaje',
          send: 'Enviar',
        }}
      />,
    );

    expect(screen.getByRole('textbox', { name: 'Mensaje' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeInTheDocument();
  });

  it('says it is connecting while the session connects', () => {
    connectionState = ConnectionState.Connecting;
    render(<AgentComposer placeholder="Type something..." />);

    expect(getInput()).toHaveAttribute('placeholder', 'Connecting…');
  });

  describe('icons', () => {
    const icon = (name: string) => <svg data-testid={name} />;

    it('replaces the send icon', () => {
      render(<AgentComposer onSend={vi.fn()} icons={{ send: icon('send') }} />);

      expect(getSubmit()).toContainElement(screen.getByTestId('send'));
    });

    it('uses the default for an icon passed as undefined', () => {
      render(<AgentComposer onSend={vi.fn()} icons={{ send: undefined }} />);

      expect(getSubmit().querySelector('svg')).toBeInTheDocument();
    });
  });

  it('lets onSubmit cancel the send', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<AgentComposer onSend={onSend} onSubmit={(event) => event.preventDefault()} />);

    await user.type(getInput(), 'Hello{Enter}');
    await user.type(getInput(), '!');
    await user.click(getSubmit());

    expect(onSend).not.toHaveBeenCalled();
    expect(getInput()).toHaveValue('Hello!');
  });

  it('sends on Enter without requestSubmit, as in Safari before 16', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const requestSubmit = HTMLFormElement.prototype.requestSubmit;
    // @ts-expect-error -- removed to stand in for an older browser
    delete HTMLFormElement.prototype.requestSubmit;
    try {
      render(<AgentComposer onSend={onSend} />);
      await user.type(getInput(), 'Hello{Enter}');
    } finally {
      HTMLFormElement.prototype.requestSubmit = requestSubmit;
    }

    expect(onSend).toHaveBeenCalledWith('Hello');
  });

  it('uses the default for a label passed as undefined', () => {
    render(<AgentComposer onSend={vi.fn()} labels={{ send: undefined }} />);

    expect(getSubmit()).toBeInTheDocument();
  });

  describe('attachments', () => {
    const photo = new File(['a'], 'photo.png', { type: 'image/png' });
    const notes = new File(['b'], 'notes.txt', { type: 'text/plain' });
    const getPicker = () => document.querySelector<HTMLInputElement>('input[type=file]')!;
    const queryFiles = () => screen.queryAllByRole('listitem').map((item) => item.textContent);

    function AttachInput() {
      const { addAttachments, disabled } = useAgentComposerAttachments();
      return (
        <input
          type="file"
          multiple
          disabled={disabled}
          onChange={(event) => addAttachments(event.target.files ?? [])}
        />
      );
    }
    const parts = (
      <>
        <AgentComposerAttachments />
        <AttachInput />
        <AgentComposerInput />
        <AgentComposerSubmit />
      </>
    );

    it('is text only by default', () => {
      render(<AgentComposer onSend={vi.fn()} />);
      expect(screen.getAllByRole('button')).toEqual([getSubmit()]);
    });

    it("can't attach while the composer is disabled", () => {
      render(
        <AgentComposer onSend={vi.fn()} disabled>
          {parts}
        </AgentComposer>,
      );
      expect(getPicker()).toBeDisabled();
    });

    it('sends files with the text, then clears both', async () => {
      const user = userEvent.setup();
      const onSend = vi.fn();
      render(<AgentComposer onSend={onSend}>{parts}</AgentComposer>);

      await user.upload(getPicker(), [photo, notes]);
      expect(queryFiles()).toEqual(['photo.png', 'notes.txt']);
      expect(screen.getByRole('status')).toHaveTextContent('2 files attached');
      await user.type(getInput(), 'Look{Enter}');

      expect(onSend).toHaveBeenCalledExactlyOnceWith('Look', { attachments: [photo, notes] });
      await waitFor(() => expect(queryFiles()).toEqual([]));
      expect(getInput()).toHaveValue('');
    });

    it('adds files from a list that empties right after, as a file input does', () => {
      const { result } = renderHook(() => useAgentComposer({ onSend: vi.fn() }));
      const add = (file: File) => {
        const list = [file];
        result.current.addAttachments(list);
        list.length = 0;
      };

      act(() => {
        add(photo);
        add(notes);
      });

      expect(result.current.attachments).toEqual([photo, notes]);
    });

    it('sends files without text', async () => {
      const user = userEvent.setup();
      const onSend = vi.fn();
      render(<AgentComposer onSend={onSend}>{parts}</AgentComposer>);

      await user.upload(getPicker(), photo);
      await user.click(getSubmit());

      expect(onSend).toHaveBeenCalledExactlyOnceWith('', { attachments: [photo] });
    });

    it('removes a file and keeps focus in the composer', async () => {
      const user = userEvent.setup();
      render(<AgentComposer onSend={vi.fn()}>{parts}</AgentComposer>);

      await user.upload(getPicker(), [photo, notes]);
      await user.click(screen.getByRole('button', { name: 'Remove photo.png' }));

      expect(queryFiles()).toEqual(['notes.txt']);
      expect(getInput()).toHaveFocus();
    });

    it('keeps files when sending fails', async () => {
      const user = userEvent.setup();
      const onError = vi.fn();
      const onSend = vi.fn().mockRejectedValue(new Error('Offline'));
      render(
        <AgentComposer onSend={onSend} onError={onError}>
          {parts}
        </AgentComposer>,
      );

      await user.upload(getPicker(), photo);
      await user.click(getSubmit());

      await waitFor(() => expect(onError).toHaveBeenCalledOnce());
      expect(queryFiles()).toEqual(['photo.png']);
    });

    it("sends files through the session's chat", async () => {
      const user = userEvent.setup();
      render(<AgentComposer>{parts}</AgentComposer>);

      await user.upload(getPicker(), photo);
      await user.type(getInput(), 'Look{Enter}');

      expect(sendMock).toHaveBeenCalledWith('Look', { attachments: [photo] });
    });
  });
});

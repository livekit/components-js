import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { ConnectionState, LocalAudioTrack, RemoteTrackPublication } from 'livekit-client';
import {
  AgentComposer,
  AgentComposerActions,
  AgentComposerField,
  AgentComposerInput,
  AgentComposerMicrophone,
  AgentComposerSubmit,
} from '@/components/agents-ui/agent-composer';

const sendMock = vi.fn();
const toggleMicrophoneMock = vi.fn();
let connectionState = ConnectionState.Connected;
let microphoneEnabled = false;
let microphonePending = false;
let microphoneTrack: LocalAudioTrack | undefined;
const useMultibandTrackVolumeMock = vi.fn<(track: unknown) => number[]>(() => [0.2, 0.8, 0.4]);
let permissions: { canPublish: boolean; canPublishSources: number[] } | undefined;
const useVoiceAssistantMock = vi.fn();
let agentAudio: RemoteTrackPublication | undefined;
// `useTrackToggle` keeps the first `onDeviceError` it's given, so the mock does too
let firstOnDeviceError: ((error: unknown) => void) | undefined;

vi.mock('@livekit/components-react', () => ({
  useVoiceAssistant: () => {
    useVoiceAssistantMock();
    return { audioTrack: agentAudio && { publication: agentAudio } };
  },
  useChat: () => ({ send: sendMock }),
  useConnectionState: () => connectionState,
  useTrackToggle: ({ onDeviceError }: { onDeviceError?: (error: unknown) => void }) => {
    firstOnDeviceError ??= onDeviceError;
    return {
      enabled: microphoneEnabled,
      pending: microphonePending,
      track: microphoneTrack && { track: microphoneTrack },
      toggle: toggleMicrophoneMock,
    };
  },
  useLocalParticipantPermissions: () => permissions,
  useMultibandTrackVolume: (track: unknown) => useMultibandTrackVolumeMock(track),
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
const getMicrophone = () => screen.getByRole('button', { name: 'Microphone' });
const getForm = () => getInput().closest('form')!;

describe('AgentComposer', () => {
  beforeEach(() => {
    sendMock.mockReset();
    toggleMicrophoneMock.mockReset().mockResolvedValue(true);
    connectionState = ConnectionState.Connected;
    microphoneEnabled = false;
    microphonePending = false;
    microphoneTrack = undefined;
    useMultibandTrackVolumeMock.mockClear();
    permissions = undefined;
    agentAudio = undefined;
    useVoiceAssistantMock.mockClear();
    firstOnDeviceError = undefined;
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
          <AgentComposerActions>
            <button type="button">Attach</button>
          </AgentComposerActions>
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
      expect(getMicrophone()).toBeDisabled();
    });

    it("turns the session's microphone on and off", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<AgentComposer />);
      expect(getMicrophone()).toHaveAttribute('aria-pressed', 'false');

      await user.click(getMicrophone());
      expect(toggleMicrophoneMock).toHaveBeenLastCalledWith(true);

      microphoneEnabled = true;
      rerender(<AgentComposer />);
      expect(getMicrophone()).toHaveAttribute('aria-pressed', 'true');

      await user.click(getMicrophone());
      expect(toggleMicrophoneMock).toHaveBeenLastCalledWith(false);
    });

    it("leaves the agent's audio alone by default", () => {
      const setEnabled = vi.fn();
      agentAudio = Object.assign(Object.create(RemoteTrackPublication.prototype), { setEnabled });
      const { rerender, unmount } = render(<AgentComposer />);

      microphoneEnabled = true;
      rerender(<AgentComposer />);
      unmount();

      expect(setEnabled).not.toHaveBeenCalled();
      expect(useVoiceAssistantMock).not.toHaveBeenCalled();
    });

    it("leaves the agent audible with pauseAgentAudio when the token can't publish audio", () => {
      const setEnabled = vi.fn();
      agentAudio = Object.assign(Object.create(RemoteTrackPublication.prototype), { setEnabled });
      permissions = { canPublish: false, canPublishSources: [] };
      render(<AgentComposer pauseAgentAudio />);

      expect(setEnabled).not.toHaveBeenCalled();
    });

    it('can turn the microphone off while the session reconnects', async () => {
      const user = userEvent.setup();
      connectionState = ConnectionState.SignalReconnecting;
      microphoneEnabled = true;
      render(<AgentComposer />);

      await user.click(getMicrophone());

      expect(getInput()).toBeDisabled();
      expect(toggleMicrophoneMock).toHaveBeenLastCalledWith(false);
    });

    it("follows the session's microphone, whatever isListening says", () => {
      const { rerender } = render(<AgentComposer isListening />);
      expect(getMicrophone()).toHaveAttribute('aria-pressed', 'false');
      expect(getInput()).toHaveAttribute('placeholder', 'Message');

      microphoneEnabled = true;
      rerender(<AgentComposer isListening={false} />);
      expect(getMicrophone()).toHaveAttribute('aria-pressed', 'true');
    });

    it("plays the agent's audio only while the microphone is on with pauseAgentAudio", () => {
      const setEnabled = vi.fn();
      agentAudio = Object.assign(Object.create(RemoteTrackPublication.prototype), { setEnabled });
      const { rerender, unmount } = render(<AgentComposer pauseAgentAudio />);
      expect(setEnabled).toHaveBeenLastCalledWith(false);

      microphoneEnabled = true;
      rerender(<AgentComposer pauseAgentAudio />);
      expect(setEnabled).toHaveBeenLastCalledWith(true);

      microphoneEnabled = false;
      rerender(<AgentComposer pauseAgentAudio />);
      expect(setEnabled).toHaveBeenLastCalledWith(false);

      unmount();
      expect(setEnabled).toHaveBeenLastCalledWith(true);
    });

    it("turns the agent's audio back on when pauseAgentAudio turns off", () => {
      const setEnabled = vi.fn();
      agentAudio = Object.assign(Object.create(RemoteTrackPublication.prototype), { setEnabled });
      const { rerender } = render(<AgentComposer pauseAgentAudio />);
      expect(setEnabled).toHaveBeenLastCalledWith(false);

      rerender(<AgentComposer />);
      expect(setEnabled).toHaveBeenLastCalledWith(true);
    });
  });

  describe('microphone', () => {
    it('is hidden without onListeningChange when using onSend', () => {
      render(<AgentComposer onSend={vi.fn()} />);

      expect(screen.queryByRole('button', { name: 'Microphone' })).not.toBeInTheDocument();
    });

    it('reports listening changes', async () => {
      const user = userEvent.setup();
      const onListeningChange = vi.fn();
      render(
        <AgentComposer
          onSend={vi.fn()}
          isListening={false}
          onListeningChange={onListeningChange}
        />,
      );

      await user.click(getMicrophone());

      expect(onListeningChange).toHaveBeenCalledExactlyOnceWith(true);
    });

    it('changes the placeholder while listening', () => {
      const { rerender, container } = render(
        <AgentComposer
          onSend={vi.fn()}
          placeholder="Type something..."
          isListening={false}
          onListeningChange={vi.fn()}
        />,
      );
      expect(getInput()).toHaveAttribute('placeholder', 'Type something...');
      expect(container.firstElementChild).not.toHaveAttribute('data-listening');

      rerender(
        <AgentComposer
          onSend={vi.fn()}
          placeholder="Type something..."
          isListening
          onListeningChange={vi.fn()}
        />,
      );
      expect(getInput()).toHaveAttribute('placeholder', 'Listening…');
      expect(getInput()).toBeEnabled();
      expect(container.firstElementChild).toHaveAttribute('data-listening');
    });

    it("keeps an input's own placeholder while listening", () => {
      render(
        <AgentComposer onSend={vi.fn()} isListening onListeningChange={vi.fn()}>
          <AgentComposerField>
            <AgentComposerInput placeholder="Type something..." />
            <AgentComposerMicrophone />
          </AgentComposerField>
        </AgentComposer>,
      );

      expect(getInput()).toHaveAttribute('placeholder', 'Type something...');
    });

    it('can be placed in a custom layout', () => {
      render(
        <AgentComposer onSend={vi.fn()} isListening onListeningChange={vi.fn()}>
          <AgentComposerField>
            <AgentComposerInput />
            <AgentComposerMicrophone aria-label="Talk" />
          </AgentComposerField>
        </AgentComposer>,
      );

      expect(screen.getByRole('button', { name: 'Talk' })).toHaveAttribute('aria-pressed', 'true');
    });
  });

  describe('microphone states', () => {
    const blocked = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });

    it('keeps focus and ignores presses while the microphone starts', async () => {
      const user = userEvent.setup();
      const onListeningChange = vi.fn();
      render(
        <AgentComposer
          onSend={vi.fn()}
          onListeningChange={onListeningChange}
          isMicrophonePending
        />,
      );

      await user.click(getMicrophone());

      expect(getMicrophone()).toHaveFocus();
      expect(getMicrophone()).toHaveAttribute('aria-busy', 'true');
      expect(onListeningChange).not.toHaveBeenCalled();
    });

    it('says when the microphone is blocked, and tries again on click', async () => {
      const user = userEvent.setup();
      const onListeningChange = vi.fn();
      render(
        <AgentComposer
          onSend={vi.fn()}
          isListening
          onListeningChange={onListeningChange}
          microphoneError={blocked}
        />,
      );

      const microphone = screen.getByRole('button', { name: 'Microphone blocked' });
      expect(microphone).toHaveAttribute('aria-pressed', 'false');

      await user.click(microphone);
      expect(onListeningChange).toHaveBeenCalledExactlyOnceWith(true);
    });

    it('treats a null error as no error', () => {
      render(<AgentComposer onSend={vi.fn()} onListeningChange={vi.fn()} microphoneError={null} />);

      expect(getMicrophone()).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('');
    });

    it("says when there's no microphone, with its own labels", () => {
      render(
        <AgentComposer
          onSend={vi.fn()}
          onListeningChange={vi.fn()}
          microphoneError={Object.assign(new Error('Not found'), { name: 'NotFoundError' })}
          labels={{ microphoneNotFound: 'Sin micrófono', microphoneNotFoundHint: 'Conecta uno.' }}
        />,
      );

      expect(screen.getByRole('button', { name: 'Sin micrófono' })).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Sin micrófono. Conecta uno.');
    });

    it('calls other failures unavailable', () => {
      render(
        <AgentComposer
          onSend={vi.fn()}
          onListeningChange={vi.fn()}
          microphoneError={new Error('No device')}
        />,
      );

      expect(screen.getByRole('button', { name: 'Microphone unavailable' })).toBeInTheDocument();
    });

    it('says how to allow a blocked microphone in a tooltip', async () => {
      const user = userEvent.setup();
      render(
        <AgentComposer onSend={vi.fn()} onListeningChange={vi.fn()} microphoneError={blocked} />,
      );

      await user.hover(screen.getByRole('button', { name: 'Microphone blocked' }));
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        "Microphone blockedAllow it in your browser's site settings.",
      );
    });

    it('says to retry an unavailable microphone in a tooltip', async () => {
      const user = userEvent.setup();
      render(
        <AgentComposer
          onSend={vi.fn()}
          onListeningChange={vi.fn()}
          microphoneError={new Error('No device')}
        />,
      );

      await user.hover(screen.getByRole('button', { name: 'Microphone unavailable' }));
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Microphone unavailablePress to try again.',
      );
    });

    it("shows the button's name in a tooltip, on or off", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<AgentComposer onSend={vi.fn()} onListeningChange={vi.fn()} />);

      await user.hover(getMicrophone());
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Microphone');

      rerender(<AgentComposer onSend={vi.fn()} isListening onListeningChange={vi.fn()} />);
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Microphone');
      expect(getMicrophone()).toHaveAttribute('aria-pressed', 'true');
    });

    it('announces an error and shows its tooltip when a press fails', async () => {
      function Composer() {
        const [error, setError] = useState<unknown>();
        return (
          <AgentComposer
            onSend={vi.fn()}
            onListeningChange={() => setError(blocked)}
            microphoneError={error}
          />
        );
      }
      render(<Composer />);
      expect(screen.getByRole('status')).toHaveTextContent('');

      // A tap, without the hover or focus that would open the tooltip anyway
      fireEvent.click(getMicrophone());

      expect(screen.getByRole('status')).toHaveTextContent(
        "Microphone blocked. Allow it in your browser's site settings.",
      );
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Microphone blocked');
    });

    it("reports the session's microphone failing to start, then clears it on retry", async () => {
      const user = userEvent.setup();
      const onMicrophoneError = vi.fn();
      toggleMicrophoneMock.mockRejectedValueOnce(blocked);
      render(<AgentComposer onMicrophoneError={onMicrophoneError} />);

      await user.click(getMicrophone());
      const microphone = await screen.findByRole('button', { name: 'Microphone blocked' });
      expect(onMicrophoneError).toHaveBeenCalledExactlyOnceWith(blocked);

      await user.click(microphone);
      expect(getMicrophone()).toBeInTheDocument();
      expect(toggleMicrophoneMock).toHaveBeenCalledTimes(2);
    });

    it("clears the session's microphone error once the microphone turns on elsewhere", async () => {
      const user = userEvent.setup();
      toggleMicrophoneMock.mockRejectedValueOnce(blocked);
      const { rerender } = render(<AgentComposer />);

      await user.click(getMicrophone());
      await screen.findByRole('button', { name: 'Microphone blocked' });

      microphoneEnabled = true;
      rerender(<AgentComposer />);

      expect(getMicrophone()).toHaveAttribute('aria-pressed', 'true');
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
        isListening
        onListeningChange={vi.fn()}
        labels={{
          message: 'Mensaje',
          send: 'Enviar',
          microphone: 'Micrófono',
          listening: 'Escuchando…',
        }}
      />,
    );

    const input = screen.getByRole('textbox', { name: 'Mensaje' });
    expect(input).toHaveAttribute('placeholder', 'Escuchando…');
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Micrófono' })).toBeInTheDocument();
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

    it('replaces each microphone icon', () => {
      const icons = {
        microphone: icon('microphone'),
        microphoneError: icon('error'),
      };
      const { rerender } = render(
        <AgentComposer onSend={vi.fn()} onListeningChange={vi.fn()} icons={icons} />,
      );
      expect(getMicrophone()).toContainElement(screen.getByTestId('microphone'));

      rerender(
        <AgentComposer
          onSend={vi.fn()}
          onListeningChange={vi.fn()}
          microphoneError={new Error('No device')}
          icons={icons}
        />,
      );
      expect(screen.getByRole('button', { name: 'Microphone unavailable' })).toContainElement(
        screen.getByTestId('error'),
      );
    });

    it('replaces the listening icon', () => {
      const icons = { microphone: icon('microphone'), stop: icon('stop') };
      const { rerender } = render(
        <AgentComposer onSend={vi.fn()} onListeningChange={vi.fn()} icons={icons} />,
      );
      expect(getMicrophone()).toContainElement(screen.getByTestId('microphone'));
      expect(screen.queryByTestId('stop')).not.toBeInTheDocument();

      rerender(
        <AgentComposer onSend={vi.fn()} onListeningChange={vi.fn()} isListening icons={icons} />,
      );
      expect(getMicrophone()).toContainElement(screen.getByTestId('stop'));
      expect(screen.queryByTestId('microphone')).not.toBeInTheDocument();
    });

    it("shows the session microphone's volume while listening", () => {
      microphoneEnabled = true;
      microphoneTrack = Object.create(LocalAudioTrack.prototype) as LocalAudioTrack;
      render(<AgentComposer />);

      expect(useMultibandTrackVolumeMock).toHaveBeenLastCalledWith(microphoneTrack);
      expect(getMicrophone().querySelectorAll('[data-lk-index]')).toHaveLength(3);
    });

    it('shows a stop icon while listening without a track', () => {
      render(<AgentComposer onSend={vi.fn()} onListeningChange={vi.fn()} isListening />);

      expect(getMicrophone().querySelector('svg')).toBeInTheDocument();
      expect(getMicrophone().querySelector('[data-lk-index]')).not.toBeInTheDocument();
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

  describe('microphone permission', () => {
    it("hides the microphone when the token can't publish audio", () => {
      permissions = { canPublish: true, canPublishSources: [1] };
      render(<AgentComposer />);

      expect(screen.queryByRole('button', { name: 'Microphone' })).not.toBeInTheDocument();
    });

    it('shows the microphone when the token can publish audio', () => {
      permissions = { canPublish: true, canPublishSources: [2] };
      render(<AgentComposer />);

      expect(getMicrophone()).toBeInTheDocument();
    });
  });

  it('reports microphone errors to the latest onMicrophoneError', () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender } = render(<AgentComposer onMicrophoneError={first} />);
    rerender(<AgentComposer onMicrophoneError={latest} />);

    act(() => firstOnDeviceError?.(new Error('No device')));

    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledOnce();
  });
});

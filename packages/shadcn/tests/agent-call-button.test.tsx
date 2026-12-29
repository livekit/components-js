import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EventEmitter } from 'node:events';
import { ConnectionState, DisconnectReason, RoomEvent, Track } from 'livekit-client';
import { AgentCallButton } from '@/components/agents-ui/agent-call-button';
import {
  AgentComposer,
  AgentComposerField,
  AgentComposerInput,
  AgentComposerSubmit,
} from '@/components/agents-ui/agent-composer';

const startMock = vi.fn();
let connectionState: ConnectionState;
const room = Object.assign(new EventEmitter(), { state: ConnectionState.Disconnected });

vi.mock('@livekit/components-react', () => ({
  useSessionContext: () => ({
    connectionState,
    isConnected: connectionState === ConnectionState.Connected,
    start: startMock,
    room,
  }),
}));

const getButton = (name = 'Start call') => screen.getByRole('button', { name });

describe('AgentCallButton', () => {
  beforeEach(() => {
    startMock.mockReset().mockResolvedValue(undefined);
    connectionState = ConnectionState.Disconnected;
  });

  it('starts the session', async () => {
    const user = userEvent.setup();
    render(<AgentCallButton />);
    expect(screen.getByText('Start call')).not.toHaveClass('sr-only');
    expect(getButton()).not.toHaveAttribute('aria-pressed');

    await user.click(getButton());

    expect(startMock).toHaveBeenCalledOnce();
  });

  it.each(['icon', 'icon-sm', 'icon-lg'] as const)(
    'hides the text at size %s, and keeps it as the name',
    (size) => {
      const { rerender } = render(<AgentCallButton size={size}>Talk</AgentCallButton>);
      expect(getButton('Talk')).toBeInTheDocument();
      expect(screen.getByText('Talk')).toHaveClass('sr-only');

      connectionState = ConnectionState.Connecting;
      rerender(
        <AgentCallButton size={size} connectingLabel="Calling">
          Talk
        </AgentCallButton>,
      );
      expect(getButton('Calling')).toHaveAttribute('aria-busy', 'true');
    },
  );

  it('starts with onStartCall instead, once while it connects', async () => {
    const user = userEvent.setup();
    const onStartCall = vi.fn(() => new Promise<void>(() => {}));
    const onClick = vi.fn();
    render(<AgentCallButton onStartCall={onStartCall} onClick={onClick} />);

    await user.click(getButton());
    await user.click(getButton('Connecting'));

    expect(onStartCall).toHaveBeenCalledOnce();
    expect(onClick).toHaveBeenCalledOnce();
    expect(startMock).not.toHaveBeenCalled();
  });

  it('passes on the devices to start with', async () => {
    const user = userEvent.setup();
    const tracks = { microphone: { enabled: false } };
    const onStartCall = vi.fn();
    const { rerender } = render(<AgentCallButton tracks={tracks} />);
    await user.click(getButton());
    expect(startMock).toHaveBeenCalledWith(expect.objectContaining({ tracks }));

    rerender(<AgentCallButton tracks={tracks} onStartCall={onStartCall} />);
    await user.click(getButton());
    expect(onStartCall).toHaveBeenCalledExactlyOnceWith({ tracks });
  });

  it('does not start when disabled, or when onClick prevents it', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AgentCallButton onClick={(event) => event.preventDefault()} />);
    await user.click(getButton());

    rerender(<AgentCallButton disabled />);
    await user.click(getButton());

    expect(startMock).not.toHaveBeenCalled();
  });

  it('says when the call cannot start, and retries', async () => {
    const user = userEvent.setup();
    const error = new Error('No token');
    const onCallError = vi.fn();
    startMock.mockRejectedValueOnce(error);
    render(<AgentCallButton onCallError={onCallError} />);

    await user.click(getButton());
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        "Couldn't start the call. Press to try again.",
      ),
    );
    expect(onCallError).toHaveBeenCalledExactlyOnceWith(error);

    await user.click(getButton());
    expect(startMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('says when the microphone is blocked', async () => {
    const user = userEvent.setup();
    const error = new DOMException('Denied', 'NotAllowedError');
    const onCallError = vi.fn();
    const onDeviceError = vi.fn();
    startMock.mockRejectedValueOnce(error);
    render(<AgentCallButton onCallError={onCallError} onDeviceError={onDeviceError} />);

    await user.click(getButton());

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Microphone blocked'));
    expect(onDeviceError).toHaveBeenCalledExactlyOnceWith({
      source: Track.Source.Microphone,
      error,
    });
    expect(onCallError).not.toHaveBeenCalled();
  });

  it.each([new Error('No token'), new DOMException('Denied', 'NotAllowedError')])(
    'leaves the error to the app without showError: %s',
    async (error) => {
      const user = userEvent.setup();
      const onError = vi.fn();
      startMock.mockRejectedValueOnce(error);
      render(<AgentCallButton showError={false} onCallError={onError} onDeviceError={onError} />);

      await user.click(getButton());

      await waitFor(() => expect(onError).toHaveBeenCalledOnce());
      expect(getButton()).not.toHaveAttribute('data-error');
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      expect(screen.getByRole('status')).toBeEmptyDOMElement();

      await user.click(getButton());
      expect(startMock).toHaveBeenCalledTimes(2);
    },
  );

  describe('when a call ends', () => {
    const endCall = (reason?: DisconnectReason) => {
      const { rerender } = render(<AgentCallButton />);
      connectionState = ConnectionState.Connected;
      act(() => void room.emit(RoomEvent.Connected));
      rerender(<AgentCallButton />);
      connectionState = ConnectionState.Disconnected;
      act(() => void room.emit(RoomEvent.Disconnected, reason));
      rerender(<AgentCallButton />);
    };

    it.each([undefined, DisconnectReason.SIGNAL_CLOSE, DisconnectReason.SERVER_SHUTDOWN])(
      'says that it dropped, until the next one: %s',
      async (reason) => {
        const user = userEvent.setup();
        endCall(reason);
        expect(screen.getByRole('status')).toHaveTextContent('Call dropped. Press to call again.');
        expect(screen.getByRole('tooltip')).toHaveTextContent('Call dropped');

        await user.click(getButton());
        expect(startMock).toHaveBeenCalledOnce();
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
      },
    );

    it.each([
      DisconnectReason.CLIENT_INITIATED,
      DisconnectReason.ROOM_DELETED,
      DisconnectReason.PARTICIPANT_REMOVED,
    ])('says nothing when it was meant to: %s', (reason) => {
      endCall(reason);
      expect(getButton()).not.toHaveAttribute('data-error');
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('says nothing about a call that never connected', () => {
      render(<AgentCallButton />);
      act(() => void room.emit(RoomEvent.Disconnected));
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });
  });

  it('renders nothing during a call', () => {
    connectionState = ConnectionState.Connected;
    const { container, rerender } = render(<AgentCallButton />);
    expect(container).toBeEmptyDOMElement();

    rerender(<AgentCallButton isConnected={false} />);
    expect(getButton()).toBeInTheDocument();
  });

  it('starts a call from the composer without sending or losing the text', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const composer = () => (
      <AgentComposer onSend={onSend}>
        <AgentComposerField>
          <AgentComposerInput />
          <AgentCallButton size="icon" />
          <AgentComposerSubmit />
        </AgentComposerField>
      </AgentComposer>
    );
    const { rerender } = render(composer());

    await user.type(screen.getByRole('textbox'), 'Hello');
    await user.click(getButton());
    connectionState = ConnectionState.Connected;
    rerender(composer());

    expect(startMock).toHaveBeenCalledOnce();
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Start call' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('Hello');
  });

  it.each([
    { outcome: 'sends', text: '' },
    { outcome: 'fails to send', text: 'Hello' },
  ])('can start a call during a message that $outcome', async ({ outcome, text }) => {
    const user = userEvent.setup();
    let settle = () => {};
    const onSend = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          settle = outcome === 'sends' ? resolve : () => reject(new Error('offline'));
        }),
    );
    const composer = () => (
      <AgentComposer onSend={onSend}>
        <AgentComposerField>
          <AgentComposerInput />
          <AgentCallButton size="icon" />
          <AgentComposerSubmit />
        </AgentComposerField>
      </AgentComposer>
    );
    const { rerender } = render(composer());

    await user.type(screen.getByRole('textbox'), 'Hello{Enter}');
    await user.click(getButton());
    connectionState = ConnectionState.Connected;
    rerender(composer());
    expect(startMock).toHaveBeenCalledOnce();
    expect(screen.getByRole('textbox')).toHaveValue('Hello');

    settle();

    // Sent once, and kept if it failed
    await waitFor(() => expect(screen.getByRole('textbox')).not.toHaveAttribute('readonly'));
    expect(screen.getByRole('textbox')).toHaveValue(text);
    expect(onSend).toHaveBeenCalledOnce();
  });
});

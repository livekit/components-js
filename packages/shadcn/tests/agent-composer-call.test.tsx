import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectionState } from 'livekit-client';
import {
  AgentComposer,
  AgentComposerField,
  type AgentComposerProps,
} from '@/components/agents-ui/agent-composer';

const toggleMicrophoneMock = vi.fn();
const startMock = vi.fn();
const endMock = vi.fn();
let connectionState: ConnectionState;
let microphoneEnabled: boolean;
let hasSession: boolean;
let devices: { deviceId: string; label: string }[];

vi.mock('@livekit/components-react', () => ({
  useVoiceAssistant: () => ({}),
  useChat: () => ({ send: vi.fn() }),
  useConnectionState: () => connectionState,
  useMaybeSessionContext: () =>
    hasSession ? { connectionState, start: startMock, end: endMock } : undefined,
  useMaybeRoomContext: () => (hasSession ? {} : undefined),
  useMediaDeviceSelect: () => ({ devices, activeDeviceId: 'a', setActiveMediaDevice: vi.fn() }),
  useTrackToggle: () => ({
    enabled: microphoneEnabled,
    pending: false,
    track: undefined,
    toggle: toggleMicrophoneMock,
  }),
  useLocalParticipantPermissions: () => undefined,
  useMultibandTrackVolume: () => [0, 0, 0],
}));

const getCall = () => screen.getByRole('button', { name: /^(Start|End) call$/ });
const queryMicrophone = () => screen.queryByRole('button', { name: 'Microphone' });
const getInput = () => screen.getByRole('textbox', { name: 'Message' });

describe('AgentComposer calls', () => {
  beforeEach(() => {
    toggleMicrophoneMock.mockReset().mockResolvedValue(true);
    startMock.mockReset().mockResolvedValue(undefined);
    endMock.mockReset().mockResolvedValue(undefined);
    connectionState = ConnectionState.Disconnected;
    microphoneEnabled = false;
    hasSession = true;
    devices = [
      { deviceId: 'a', label: 'Built-in' },
      { deviceId: 'b', label: 'Headset' },
    ];
  });

  it('has no call button by default', () => {
    render(<AgentComposer onSend={vi.fn()} onListeningChange={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'Start call' })).not.toBeInTheDocument();
    expect(queryMicrophone()).toBeInTheDocument();
  });

  describe('with call', () => {
    it('throws outside SessionProvider', () => {
      hasSession = false;
      vi.spyOn(console, 'error').mockImplementation(() => {});

      expect(() => render(<AgentComposer call />)).toThrow('must be used inside SessionProvider');
      vi.mocked(console.error).mockRestore();
    });

    it('starts the session, then ends it, from the same button', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<AgentComposer call />);
      const button = getCall();
      expect(getInput()).toBeDisabled();
      expect(queryMicrophone()).not.toBeInTheDocument();
      expect(button).toHaveAccessibleName('Start call');
      expect(button).not.toHaveAttribute('aria-pressed');

      await user.click(button);
      expect(startMock).toHaveBeenCalledOnce();

      connectionState = ConnectionState.Connected;
      rerender(<AgentComposer call />);
      expect(getCall()).toBe(button);
      expect(button).toHaveAccessibleName('End call');
      expect(getInput()).toBeEnabled();

      await user.click(button);
      expect(endMock).toHaveBeenCalledOnce();
      expect(toggleMicrophoneMock).not.toHaveBeenCalled();
    });

    it('can end a call, and start another, while the agent has not joined', async () => {
      const user = userEvent.setup();
      // `start` waits for the agent
      startMock.mockReturnValue(new Promise(() => {}));
      const { rerender } = render(<AgentComposer call />);

      await user.click(getCall());
      expect(getCall()).toHaveAttribute('aria-busy', 'true');

      connectionState = ConnectionState.Connected;
      rerender(<AgentComposer call />);
      expect(getCall()).not.toHaveAttribute('aria-busy');
      await user.click(getCall());
      expect(endMock).toHaveBeenCalledOnce();
      expect(startMock.mock.calls[0][0].signal.aborted).toBe(true);

      connectionState = ConnectionState.Disconnected;
      rerender(<AgentComposer call />);
      expect(getCall()).not.toHaveAttribute('aria-busy');
      await user.click(getCall());
      expect(startMock).toHaveBeenCalledTimes(2);
    });

    it('says when a call cannot start, and retries', async () => {
      const user = userEvent.setup();
      const error = new Error('No token');
      const onCallError = vi.fn();
      startMock.mockRejectedValueOnce(error);
      render(<AgentComposer call onCallError={onCallError} />);

      await user.click(getCall());
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(
          "Couldn't start the call. Press to try again.",
        ),
      );
      expect(onCallError).toHaveBeenCalledExactlyOnceWith(error);

      await user.click(getCall());
      expect(startMock).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('status')).toHaveTextContent('');
    });

    it('goes on without a blocked microphone, and says why it is off', async () => {
      const user = userEvent.setup();
      startMock.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
      const { rerender } = render(<AgentComposer call />);

      await user.click(getCall());
      connectionState = ConnectionState.Connected;
      rerender(<AgentComposer call />);

      expect(getCall()).toHaveAccessibleName('End call');
      expect(getCall()).not.toHaveAttribute('data-error');
      expect(queryMicrophone()).toHaveAttribute('data-error');
    });

    it('mutes without ending the call', async () => {
      const user = userEvent.setup();
      connectionState = ConnectionState.Connected;
      microphoneEnabled = true;
      const { rerender } = render(<AgentComposer call />);
      expect(getInput()).toHaveAttribute('placeholder', 'Listening…');

      await user.click(queryMicrophone()!);
      expect(toggleMicrophoneMock).toHaveBeenCalledExactlyOnceWith(false);
      expect(endMock).not.toHaveBeenCalled();

      microphoneEnabled = false;
      rerender(<AgentComposer call />);
      expect(getInput()).toHaveAttribute('placeholder', 'Message');
      expect(getCall()).toHaveAccessibleName('End call');
    });

    it('has a menu to pick a microphone during a call', () => {
      connectionState = ConnectionState.Connected;
      render(<AgentComposer call />);

      expect(screen.getByRole('combobox', { name: 'Choose microphone' })).toBeInTheDocument();
    });

    it('only shows the call button in red', () => {
      connectionState = ConnectionState.Connected;
      render(<AgentComposer call />);

      expect(queryMicrophone()).toHaveAttribute('data-state', 'off');
      expect(queryMicrophone()!.className).not.toMatch(/off\S*(bg|text)-destructive/);
      expect(screen.getByRole('combobox').className).not.toMatch(/off\S*(bg|text)-destructive/);
      expect(getCall().className).toContain('destructive');
    });

    it('can end a call while the session reconnects', async () => {
      const user = userEvent.setup();
      connectionState = ConnectionState.Reconnecting;
      render(<AgentComposer call />);

      expect(getInput()).toBeDisabled();
      await user.click(getCall());
      expect(endMock).toHaveBeenCalledOnce();
    });

    it('cannot start a call when disabled, but can end one', () => {
      const { rerender } = render(<AgentComposer call disabled />);
      expect(getCall()).toBeDisabled();

      connectionState = ConnectionState.Connected;
      rerender(<AgentComposer call disabled />);
      expect(getCall()).toBeEnabled();
    });

    it("uses the session's microphone with onSend", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<AgentComposer call onSend={vi.fn()} />);
      expect(getInput()).toBeEnabled();
      expect(queryMicrophone()).not.toBeInTheDocument();

      // The microphone opens before the call connects
      microphoneEnabled = true;
      connectionState = ConnectionState.Connecting;
      rerender(<AgentComposer call onSend={vi.fn()} />);
      expect(getInput()).toHaveAttribute('placeholder', 'Message');

      connectionState = ConnectionState.Connected;
      rerender(<AgentComposer call onSend={vi.fn()} />);
      expect(getInput()).toHaveAttribute('placeholder', 'Listening…');
      await user.click(queryMicrophone()!);
      expect(toggleMicrophoneMock).toHaveBeenCalledExactlyOnceWith(false);
    });
  });

  describe('with onCallChange', () => {
    const renderCall = (props: Partial<AgentComposerProps>) =>
      render(<AgentComposer onSend={vi.fn()} onCallChange={vi.fn()} {...props} />);

    it('leaves the session alone', async () => {
      const user = userEvent.setup();
      const onCallChange = vi.fn();
      const { rerender } = renderCall({ onCallChange });

      await user.click(getCall());
      expect(onCallChange).toHaveBeenLastCalledWith(true);

      rerender(<AgentComposer onSend={vi.fn()} onCallChange={onCallChange} isInCall />);
      await user.click(getCall());
      expect(onCallChange).toHaveBeenLastCalledWith(false);
      expect(startMock).not.toHaveBeenCalled();
      expect(endMock).not.toHaveBeenCalled();
    });

    it('works without a session, where the microphone has no menu', async () => {
      hasSession = false;
      const user = userEvent.setup();
      const onListeningChange = vi.fn();
      renderCall({ isInCall: true, isListening: true, onListeningChange });

      await user.click(queryMicrophone()!);
      expect(onListeningChange).toHaveBeenCalledExactlyOnceWith(false);
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    });

    it('ignores presses while a call starts', async () => {
      const user = userEvent.setup();
      const onCallChange = vi.fn();
      renderCall({ onCallChange, isCallPending: true });

      await user.click(getCall());
      expect(onCallChange).not.toHaveBeenCalled();
    });

    it('uses custom labels and icons', () => {
      renderCall({
        isInCall: true,
        labels: { endCall: 'Colgar' },
        icons: { endCall: <svg data-testid="end" /> },
      });

      expect(screen.getByRole('button', { name: 'Colgar' })).toContainElement(
        screen.getByTestId('end'),
      );
    });
  });

  it('only outlines the field when asked', () => {
    render(
      <>
        <AgentComposerField data-testid="plain" />
        <AgentComposerField data-testid="outline" variant="outline" />
      </>,
    );

    expect(screen.getByTestId('plain')).not.toHaveClass('border');
    expect(screen.getByTestId('outline')).toHaveClass('border');
  });
});

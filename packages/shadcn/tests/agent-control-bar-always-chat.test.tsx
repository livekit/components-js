import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectionState } from 'livekit-client';
import { useAgentComposerAttachments } from '@/components/agents-ui/agent-composer';
import { AgentControlBar } from '@/components/agents-ui/agent-control-bar';

const sendMock = vi.fn();
const startMock = vi.fn();
const endMock = vi.fn();
const toggleMock = vi.fn();
let connectionState: ConnectionState;
let microphoneEnabled: boolean;

vi.mock('@livekit/components-react', () => ({
  useChat: () => ({ send: sendMock }),
  useConnectionState: () => connectionState,
  useSessionContext: () => ({
    connectionState,
    isConnected: connectionState === ConnectionState.Connected,
    start: startMock,
    end: endMock,
    local: {},
  }),
  useMaybeRoomContext: () => ({}),
  useMediaDeviceSelect: () => ({
    devices: [{ deviceId: 'a', label: 'Built-in' }],
    activeDeviceId: 'a',
    setActiveMediaDevice: vi.fn(),
  }),
  useTrackToggle: ({ source }: { source: string }) => ({
    enabled: microphoneEnabled,
    pending: false,
    toggle: (enabled?: boolean) => toggleMock(source, enabled),
  }),
  usePersistentUserChoices: () => ({
    saveAudioInputEnabled: vi.fn(),
    saveVideoInputEnabled: vi.fn(),
    saveAudioInputDeviceId: vi.fn(),
    saveVideoInputDeviceId: vi.fn(),
  }),
  useLocalParticipantPermissions: () =>
    connectionState === ConnectionState.Connected
      ? { canPublish: true, canPublishSources: [], canPublishData: true }
      : undefined,
  useMultibandTrackVolume: () => [0, 0, 0],
}));

const getInput = () => screen.getByRole('textbox', { name: 'Message' });
const getStart = () => screen.getByRole('button', { name: 'Start call' });
const queryStart = () => screen.queryByRole('button', { name: 'Start call' });
const queryEnd = () => screen.queryByRole('button', { name: /end call/i });
const queryMicrophone = () => screen.queryByRole('button', { name: 'Toggle microphone' });

function AttachInput() {
  const { addAttachments } = useAgentComposerAttachments();
  return <input type="file" onChange={(event) => addAttachments(event.target.files ?? [])} />;
}

describe('AgentControlBar with chatMode="always"', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    startMock.mockReset().mockResolvedValue(undefined);
    connectionState = ConnectionState.Disconnected;
    microphoneEnabled = false;
  });

  it('has no start button by default', () => {
    render(<AgentControlBar />);

    expect(queryStart()).not.toBeInTheDocument();
  });

  it('starts a call, then shows its controls in place of the start button', async () => {
    const user = userEvent.setup();
    const bar = <AgentControlBar chatMode="always" />;
    const { rerender } = render(bar);
    expect(queryMicrophone()).not.toBeInTheDocument();
    expect(queryEnd()).not.toBeInTheDocument();
    expect(getStart()).not.toHaveAttribute('aria-pressed');
    // The session's chat isn't connected yet
    expect(getInput()).toBeDisabled();

    await user.click(getStart());
    expect(startMock).toHaveBeenCalledOnce();

    connectionState = ConnectionState.Connected;
    rerender(<AgentControlBar chatMode="always" />);
    expect(queryStart()).not.toBeInTheDocument();
    expect(queryMicrophone()).toBeInTheDocument();
    expect(getInput()).toBeEnabled();

    await user.click(queryEnd()!);
    expect(endMock).toHaveBeenCalledOnce();
  });

  it('keeps the typed text and moves focus when the call starts and ends', async () => {
    const user = userEvent.setup();
    const bar = () => <AgentControlBar chatMode="always" onSend={vi.fn()} />;
    const { rerender } = render(bar());
    const input = getInput();
    await user.type(input, 'Hello');
    await user.click(getStart());

    connectionState = ConnectionState.Connected;
    rerender(bar());
    expect(getInput()).toBe(input);
    expect(input).toHaveValue('Hello');
    // Not End call, so pressing Enter twice doesn't end the call
    expect(screen.getByRole('group', { name: 'Call controls' })).toHaveFocus();

    await user.click(queryEnd()!);
    connectionState = ConnectionState.Disconnected;
    rerender(bar());
    expect(getStart()).toHaveFocus();
    expect(input).toHaveValue('Hello');
  });

  it("leaves focus in the text box when a call it didn't start connects", async () => {
    const bar = () => <AgentControlBar chatMode="always" onSend={vi.fn()} />;
    const { rerender } = render(bar());
    getInput().focus();

    connectionState = ConnectionState.Connected;
    rerender(bar());
    expect(getInput()).toHaveFocus();
  });

  it('sends with onSend, before a call too', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<AgentControlBar chatMode="always" onSend={onSend} />);

    await user.type(getInput(), 'Hello{Enter}');

    expect(onSend).toHaveBeenCalledWith('Hello');
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('starts with onStartCall instead of the session', async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const onStartCall = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(<AgentControlBar chatMode="always" onStartCall={onStartCall} />);

    await user.click(getStart());
    expect(getStart()).toHaveAttribute('aria-busy', 'true');
    await user.click(getStart());
    expect(onStartCall).toHaveBeenCalledOnce();
    expect(startMock).not.toHaveBeenCalled();

    finish();
    await waitFor(() => expect(getStart()).not.toHaveAttribute('aria-busy'));
  });

  it('says when a call cannot start, and retries', async () => {
    const user = userEvent.setup();
    const error = new Error('No token');
    const onCallError = vi.fn();
    startMock.mockRejectedValueOnce(error);
    render(<AgentControlBar chatMode="always" onCallError={onCallError} />);

    await user.click(getStart());
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        "Couldn't start the call. Press to try again.",
      ),
    );
    expect(onCallError).toHaveBeenCalledExactlyOnceWith(error);

    await user.click(getStart());
    expect(startMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('goes on without a blocked microphone, and says so until it turns on', async () => {
    const user = userEvent.setup();
    const onDeviceError = vi.fn();
    const onCallError = vi.fn();
    const bar = () => (
      <AgentControlBar chatMode="always" onDeviceError={onDeviceError} onCallError={onCallError} />
    );
    startMock.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
    const { rerender } = render(bar());

    await user.click(getStart());
    connectionState = ConnectionState.Connected;
    rerender(bar());
    await waitFor(() => expect(queryMicrophone()).toHaveAttribute('data-error'));
    expect(onDeviceError).toHaveBeenCalledOnce();
    expect(onCallError).not.toHaveBeenCalled();

    microphoneEnabled = true;
    rerender(bar());
    microphoneEnabled = false;
    rerender(bar());
    expect(queryMicrophone()).not.toHaveAttribute('data-error');
  });

  it('can start another call while the first still waits for the agent', async () => {
    const user = userEvent.setup();
    startMock.mockReturnValue(new Promise(() => {}));
    const { rerender } = render(<AgentControlBar chatMode="always" />);

    await user.click(getStart());
    connectionState = ConnectionState.Connected;
    rerender(<AgentControlBar chatMode="always" />);
    connectionState = ConnectionState.Disconnected;
    rerender(<AgentControlBar chatMode="always" />);

    expect(startMock.mock.calls[0][0].signal.aborted).toBe(true);
    expect(getStart()).not.toHaveAttribute('aria-busy');
    await user.click(getStart());
    expect(startMock).toHaveBeenCalledTimes(2);
  });

  it('shows your own controls before and during a call, outside the form', () => {
    const bar = () => <AgentControlBar chatMode="always" actions={<button>Model</button>} />;
    const { rerender } = render(bar());
    // Inside the form, a button without a type would send the message
    expect(screen.getByRole('button', { name: 'Model' }).closest('form')).toBeNull();

    connectionState = ConnectionState.Connected;
    rerender(bar());
    expect(screen.getByRole('button', { name: 'Model' })).toBeInTheDocument();
  });

  it('hides start and end with controls', () => {
    const bar = () => (
      <AgentControlBar chatMode="always" controls={{ start: false, leave: false }} />
    );
    const { rerender } = render(bar());
    expect(queryStart()).not.toBeInTheDocument();

    connectionState = ConnectionState.Connected;
    rerender(bar());
    expect(queryEnd()).not.toBeInTheDocument();
  });

  it.each(['always', 'toggle'] as const)(
    'sends files your own button attached in %s mode',
    async (chatMode) => {
      const user = userEvent.setup();
      connectionState = ConnectionState.Connected;
      const file = new File(['a'], 'photo.png', { type: 'image/png' });
      render(<AgentControlBar chatMode={chatMode} isChatOpen inputActions={<AttachInput />} />);

      await user.upload(document.querySelector<HTMLInputElement>('input[type=file]')!, file);
      expect(screen.getByRole('listitem')).toHaveTextContent('photo.png');
      await user.type(getInput(), 'Look{Enter}');

      // Always mode adds nothing of its own: the composer sends through the session's chat
      expect(sendMock).toHaveBeenCalledWith('Look', { attachments: [file] });
    },
  );

  describe('showControlsBeforeCall', () => {
    const bar = (props = {}) => (
      <AgentControlBar chatMode="always" showControlsBeforeCall {...props} />
    );
    const getMicrophone = () => screen.getByRole('button', { name: 'Toggle microphone' });
    const getCamera = () => screen.getByRole('button', { name: 'Toggle camera' });

    it('shows the controls before a call, with only the microphone on', () => {
      render(bar());

      expect(getMicrophone()).toHaveAttribute('aria-pressed', 'true');
      expect(getCamera()).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByRole('button', { name: 'Toggle screen share' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      expect(queryEnd()).not.toBeInTheDocument();
    });

    it('hides what controls turns off', () => {
      render(bar({ controls: { microphone: false } }));

      expect(queryMicrophone()).not.toBeInTheDocument();
      expect(getCamera()).toBeInTheDocument();
    });

    it('starts muted, without touching a device before the call', async () => {
      const user = userEvent.setup();
      const { rerender } = render(bar());

      await user.click(getMicrophone());
      expect(getMicrophone()).toHaveAttribute('aria-pressed', 'false');
      expect(toggleMock).not.toHaveBeenCalled();
      await user.click(getStart());
      expect(startMock.mock.calls[0][0].tracks.microphone.enabled).toBe(false);

      connectionState = ConnectionState.Connected;
      rerender(bar());
      expect(toggleMock).not.toHaveBeenCalled();
    });

    it('gives onStartCall what to start with', async () => {
      const user = userEvent.setup();
      const onStartCall = vi.fn();
      render(bar({ onStartCall }));

      await user.click(getMicrophone());
      await user.click(getStart());

      expect(onStartCall).toHaveBeenCalledExactlyOnceWith({
        tracks: { microphone: { enabled: false, publishOptions: { preConnectBuffer: true } } },
      });
    });

    it('turns the camera on once, when the call is on', async () => {
      const user = userEvent.setup();
      const { rerender } = render(bar());

      await user.click(getCamera());
      await user.click(getStart());
      expect(toggleMock).not.toHaveBeenCalled();

      connectionState = ConnectionState.Connected;
      rerender(bar());
      rerender(bar());
      expect(toggleMock).toHaveBeenCalledExactlyOnceWith('camera', true);
    });

    it('applies muting while the call connects', async () => {
      const user = userEvent.setup();
      const { rerender } = render(bar());

      await user.click(getStart());
      await user.click(getMicrophone());
      connectionState = ConnectionState.Connected;
      rerender(bar());

      expect(toggleMock).toHaveBeenCalledExactlyOnceWith('microphone', false);
    });
  });

  it.each([
    ['default', false],
    ['outline', false],
    ['livekit', true],
  ] as const)('with the %s variant, red for off is %s', (variant, isRed) => {
    render(<AgentControlBar variant={variant} controls={{ microphone: true, chat: true }} />);

    const { className } = screen.getByRole('button', { name: 'Toggle microphone' });
    expect(className.includes('text-destructive')).toBe(isRed);
    expect(screen.getByRole('button', { name: 'Toggle transcript' }).className).not.toContain(
      'text-destructive',
    );
  });

  it('has one style, whatever the variant', () => {
    connectionState = ConnectionState.Connected;
    const { container, rerender } = render(<AgentControlBar chatMode="always" />);
    const classes = () => [...container.querySelectorAll('*')].map((e) => e.getAttribute('class'));
    const before = classes();
    // Red is for errors and End call, not for a device that's off
    expect(queryMicrophone()!.className).not.toContain('text-destructive');

    rerender(<AgentControlBar chatMode="always" variant="livekit" />);
    expect(classes()).toEqual(before);
  });

  it('shows your own controls in the toggle layout too', () => {
    render(<AgentControlBar actions={<button>Model</button>} />);

    expect(screen.getByRole('button', { name: 'Model' })).toBeInTheDocument();
  });
});

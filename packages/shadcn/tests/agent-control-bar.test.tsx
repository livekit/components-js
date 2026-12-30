import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AgentControlBar } from '@/components/agents-ui/agent-control-bar';
import * as controlBarHooks from '@/hooks/agents-ui/use-agent-control-bar';
import { type AgentError } from '@/hooks/agents-ui/use-agent-error';

const sendMock = vi.fn();
const sessionMock = { isConnected: false };

vi.mock('@livekit/components-react', () => ({
  useChat: () => ({ send: sendMock }),
  useSessionContext: () => sessionMock,
}));

vi.mock('@/hooks/agents-ui/use-agent-control-bar', () => ({
  useInputControls: vi.fn(() => ({
    microphoneTrack: undefined,
    cameraToggle: { enabled: false, pending: false, toggle: vi.fn() },
    microphoneToggle: { enabled: false, pending: false, toggle: vi.fn() },
    screenShareToggle: { enabled: false, pending: false, toggle: vi.fn() },
    handleAudioDeviceChange: vi.fn(),
    handleVideoDeviceChange: vi.fn(),
    handleMicrophoneDeviceSelectError: vi.fn(),
    handleCameraDeviceSelectError: vi.fn(),
  })),
  usePublishPermissions: vi.fn(() => ({
    camera: true,
    microphone: true,
    screenShare: true,
    data: true,
  })),
}));

const agentErrorMock = vi.fn<() => AgentError | undefined>();

vi.mock('@/hooks/agents-ui/use-agent-error', () => ({
  useAgentError: () => agentErrorMock(),
}));

const trackControlProps: any[] = [];

vi.mock('@/components/agents-ui/agent-track-control', () => ({
  AgentTrackControl: ({ kind, pending, error, ...props }: any) => {
    trackControlProps.push({ kind, pending, error, disabled: props.disabled });
    return <div data-testid="track-control" data-kind={kind} {...props} />;
  },
}));

vi.mock('@/components/agents-ui/agent-track-toggle', () => ({
  AgentTrackToggle: ({ source, ...props }: any) => (
    <button data-testid="track-toggle" data-source={source} {...props} />
  ),
  activeToggleStyles: [],
  agentTrackToggleVariants: (args: any) => args?.className ?? '',
}));

vi.mock('@/components/agents-ui/agent-disconnect-button', () => ({
  AgentDisconnectButton: ({ disabled, children, ...props }: any) => (
    <button
      type="button"
      data-testid="disconnect-button"
      data-disabled={disabled ? 'true' : 'false'}
      {...props}
    >
      {children}
    </button>
  ),
}));

vi.mock('@/components/ui/toggle', () => ({
  Toggle: ({ pressed, onPressedChange, ...props }: any) => (
    <button
      type="button"
      data-testid="toggle"
      data-pressed={pressed ? 'true' : 'false'}
      onClick={() => onPressedChange?.(!pressed)}
      {...props}
    />
  ),
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));

vi.mock('motion/react', () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  },
}));

describe('AgentControlBar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionMock.isConnected = false;
    trackControlProps.length = 0;
    agentErrorMock.mockReturnValue(undefined);
  });

  it("says when a message didn't send, and keeps it", async () => {
    const user = userEvent.setup();
    const error = new Error('Offline');
    sendMock.mockRejectedValueOnce(error);
    const onSendError = vi.fn();
    render(<AgentControlBar isChatOpen onSendError={onSendError} />);

    await user.type(screen.getByRole('textbox'), 'Hello{Enter}');

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Message not sent');
    expect(onSendError).toHaveBeenCalledExactlyOnceWith(error);
    expect(screen.getByRole('textbox')).toHaveValue('Hello');
  });

  describe('agent errors', () => {
    it.each([
      ['no-answer', "The agent didn't answer. End the call and try again."],
      ['left', 'The agent left the call. End the call and try again.'],
    ] as const)('says what went wrong: %s', (error, message) => {
      const { rerender } = render(<AgentControlBar isConnected />);
      expect(screen.queryByText(message)).not.toBeInTheDocument();

      agentErrorMock.mockReturnValue(error);
      rerender(<AgentControlBar isConnected className="changed" />);
      expect(screen.getByText(message).closest('[role="status"]')).toBeInTheDocument();
    });

    it("doesn't mention End call when it's hidden", () => {
      agentErrorMock.mockReturnValue('left');
      render(<AgentControlBar isConnected controls={{ leave: false }} />);
      expect(screen.getByText('The agent left the call.')).toBeInTheDocument();
    });

    it('leaves errors to the app without showError', () => {
      agentErrorMock.mockReturnValue('left');
      render(<AgentControlBar isConnected showError={false} />);
      expect(screen.queryByText(/The agent left/)).not.toBeInTheDocument();
    });
  });

  it('marks starting tracks pending, not disabled, and passes their errors', () => {
    const microphoneError = new DOMException('Permission denied', 'NotAllowedError');
    const cameraError = new Error('Device lost');
    vi.mocked(controlBarHooks.useInputControls).mockReturnValueOnce({
      ...vi.mocked(controlBarHooks.useInputControls)(),
      cameraToggle: { enabled: false, pending: true, toggle: vi.fn() },
      microphoneToggle: { enabled: false, pending: true, toggle: vi.fn() },
      microphoneError,
      cameraError,
    } as any);

    render(<AgentControlBar isConnected />);

    const byKind = (kind: string) => trackControlProps.findLast((props) => props.kind === kind);
    expect(byKind('audioinput')).toMatchObject({ pending: true, error: microphoneError });
    expect(byKind('videoinput')).toMatchObject({ pending: true, error: cameraError });
    expect(byKind('audioinput').disabled).toBeUndefined();
    expect(byKind('videoinput').disabled).toBeUndefined();
  });

  it('renders expected controls by default', () => {
    render(<AgentControlBar isConnected />);
    expect(screen.getAllByTestId('track-control')).toHaveLength(2);
    expect(screen.getByTestId('track-toggle')).toBeInTheDocument();
    expect(screen.getByTestId('toggle')).toBeInTheDocument();
    expect(screen.getByTestId('disconnect-button')).toBeInTheDocument();
  });

  // `livekit` adds its round shape to `default`
  it.each([
    ['default', 'default'],
    ['outline', 'outline'],
    ['livekit', 'default'],
  ] as const)('with the %s variant, device buttons are %s', (variant, expected) => {
    render(<AgentControlBar isConnected variant={variant} />);

    for (const control of screen.getAllByTestId('track-control')) {
      expect(control).toHaveAttribute('variant', expected);
    }
    expect(screen.getByTestId('track-toggle')).toHaveAttribute('variant', expected);
  });

  it.each(['default', 'outline', 'livekit'] as const)(
    'with the %s variant, the End call button keeps its solid red',
    (variant) => {
      render(<AgentControlBar isConnected variant={variant} />);

      expect(screen.getByTestId('disconnect-button').className).not.toMatch(/bg-|destructive/);
    },
  );

  it('applies html attributes (id, class, style, aria)', () => {
    render(
      <AgentControlBar
        isConnected
        id="agent-controls"
        className="custom-class"
        style={{ opacity: 0.8 }}
        aria-label="Custom controls label"
      />,
    );
    const controls = screen.getByLabelText('Custom controls label');
    expect(controls).toHaveAttribute('id', 'agent-controls');
    expect(controls).toHaveClass('custom-class');
    expect(controls).toHaveStyle({ opacity: '0.8' });
  });

  it('applies click handler', () => {
    const onClick = vi.fn();
    render(<AgentControlBar isConnected data-testid="agent-controls" onClick={onClick} />);
    const controls = screen.getByTestId('agent-controls');
    fireEvent.click(controls);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('disables disconnect when not connected', () => {
    render(<AgentControlBar isConnected={false} />);
    expect(screen.getByTestId('disconnect-button')).toHaveAttribute('data-disabled', 'true');
  });

  it('enables disconnect when the session is connected', () => {
    sessionMock.isConnected = true;
    render(<AgentControlBar />);
    expect(screen.getByTestId('disconnect-button')).toHaveAttribute('data-disabled', 'false');
  });

  it('disables disconnect when the session is not connected', () => {
    render(<AgentControlBar />);
    expect(screen.getByTestId('disconnect-button')).toHaveAttribute('data-disabled', 'true');
  });

  it('prefers isConnected over the session', () => {
    sessionMock.isConnected = true;
    render(<AgentControlBar isConnected={false} />);
    expect(screen.getByTestId('disconnect-button')).toHaveAttribute('data-disabled', 'true');
  });

  it('renders null and warns when all controls are false', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(controlBarHooks.usePublishPermissions).mockReturnValue({
      camera: false,
      microphone: false,
      screenShare: false,
      data: false,
    });

    const { container } = render(
      <AgentControlBar
        controls={{
          leave: false,
          microphone: false,
          screenShare: false,
          camera: false,
          chat: false,
        }}
      />,
    );

    expect(container.firstChild).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(
      'AgentControlBar: `visibleControls` contains only false values.',
    );
    warnSpy.mockRestore();
  });

  it('focuses the chat input when chat opens', () => {
    const { rerender } = render(<AgentControlBar isChatOpen={false} />);
    const input = screen.getByPlaceholderText('Type something...');
    expect(input).not.toHaveFocus();

    rerender(<AgentControlBar isChatOpen />);
    expect(input).toHaveFocus();
  });

  it('focuses the chat input when chat is open on mount', () => {
    render(<AgentControlBar isChatOpen />);
    expect(screen.getByPlaceholderText('Type something...')).toHaveFocus();
  });

  it('does not focus the chat input when chat is closed on mount', () => {
    render(<AgentControlBar isChatOpen={false} />);
    expect(screen.getByPlaceholderText('Type something...')).not.toHaveFocus();
  });

  it('sends chat messages when chat is open', async () => {
    const user = userEvent.setup();
    render(<AgentControlBar isChatOpen />);

    const input = screen.getByPlaceholderText('Type something...');
    await user.type(input, 'Hello world');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      expect(sendMock).toHaveBeenCalledWith('Hello world');
    });
  });

  describe('when sending fails', () => {
    beforeEach(() => {
      sendMock.mockRejectedValueOnce(new Error('Data channel closed'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      vi.mocked(console.error).mockRestore();
    });

    it('keeps the message in the input', async () => {
      const user = userEvent.setup();
      render(<AgentControlBar isChatOpen />);
      const input = screen.getByPlaceholderText('Type something...');

      await user.type(input, 'Hello world{Enter}');

      await waitFor(() => expect(input).not.toHaveAttribute('readonly'));
      expect(input).toHaveValue('Hello world');
    });
  });
});

import React, { useEffect, useRef, useState } from 'react';
import { StoryObj } from '@storybook/react-vite';
import {
  type ReceivedChatMessage,
  RoomAudioRenderer,
  SessionProvider,
  useAgent,
  useSession,
  useSessionContext,
  useSessionMessages,
} from '@livekit/components-react';
import {
  createLocalAudioTrack,
  type LocalAudioTrack,
  Participant,
  Room,
  TokenSource,
} from 'livekit-client';
import { AgentSessionProvider } from '../../.storybook/lk-decorators/AgentSessionProvider';
import {
  AgentChatTranscript,
  AgentComposer,
  AgentComposerActions,
  AgentComposerCall,
  AgentComposerField,
  AgentComposerInput,
  AgentComposerMicrophone,
  AgentComposerSubmit,
  AgentComposerProps,
  AgentTrackControl,
  AgentTrackToggle,
} from '@livekit/agents-ui';

interface Args extends AgentComposerProps {
  placeholder: string;
  sendDelay: number;
  failSend: boolean;
  /** How long the mock agent takes to reply, in milliseconds. 0 means it doesn't reply. */
  replyDelay: number;
}

const LOCAL_PARTICIPANT = new Room().localParticipant;
const AGENT_PARTICIPANT = new Participant('mock-agent-sid', 'agent', 'Agent');

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Mirrors what `useChat` does with a real session: a message shows up once it's sent, and a send
 * that fails rejects.
 */
function useMockChat({
  sendDelay,
  failSend,
  replyDelay,
}: Pick<Args, 'sendDelay' | 'failSend' | 'replyDelay'>) {
  const [messages, setMessages] = useState<ReceivedChatMessage[]>([
    {
      id: 'greeting',
      timestamp: Date.now(),
      message: 'Hi! How can I help?',
      from: AGENT_PARTICIPANT,
    },
  ]);

  const [responding, setResponding] = useState(false);
  const replyTimeout = useRef<ReturnType<typeof setTimeout>>(undefined);

  const reply = () => {
    if (!replyDelay) return;
    clearTimeout(replyTimeout.current);
    setResponding(true);
    replyTimeout.current = setTimeout(() => {
      setResponding(false);
      setMessages((previous) => [
        ...previous,
        {
          id: crypto.randomUUID(),
          timestamp: Date.now(),
          message: 'Here’s my answer.',
          from: AGENT_PARTICIPANT,
        },
      ]);
    }, replyDelay);
  };

  const send = async (message: string) => {
    await wait(sendDelay);
    if (failSend) throw new Error("Couldn't send");
    setMessages((previous) => [
      ...previous,
      { id: crypto.randomUUID(), timestamp: Date.now(), message, from: LOCAL_PARTICIPANT },
    ]);
    reply();
  };

  return { messages, send, responding };
}

/**
 * Opens your real microphone while listening, so the button shows a spinner while it starts and
 * an error if you block access.
 */
function useMockMicrophone(initialError?: unknown) {
  const [listening, setListening] = useState(false);
  const [track, setTrack] = useState<LocalAudioTrack>();
  const [error, setError] = useState<unknown>(initialError);
  const pending = listening && !track && error === undefined;

  useEffect(() => {
    if (!listening) return;
    let cancelled = false;
    let opened: LocalAudioTrack | undefined;
    createLocalAudioTrack()
      .then((created) => {
        opened = created;
        if (cancelled) created.stop();
        else setTrack(created);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(reason);
        setListening(false);
      });
    return () => {
      cancelled = true;
      opened?.stop();
      setTrack(undefined);
    };
  }, [listening]);

  const handleListeningChange = (next: boolean) => {
    setError(undefined);
    setListening(next);
  };

  return { listening, onListeningChange: handleListeningChange, pending, error, track };
}

function MockChat({ sendDelay, failSend, replyDelay, microphoneError, children, ...props }: Args) {
  const { messages, send, responding } = useMockChat({
    sendDelay,
    failSend,
    replyDelay,
  });
  const microphone = useMockMicrophone(microphoneError);

  return (
    <div className="flex h-[480px] w-96 flex-col gap-2">
      <AgentChatTranscript
        messages={messages}
        agentState={responding ? 'thinking' : 'listening'}
        className="flex-1"
      />
      <AgentComposer
        isListening={microphone.listening}
        onListeningChange={microphone.onListeningChange}
        isMicrophonePending={microphone.pending}
        microphoneError={microphone.error}
        microphoneTrack={microphone.track}
        {...props}
        onSend={send}
      >
        {children}
      </AgentComposer>
    </div>
  );
}

export default {
  component: AgentComposer,
  subcomponents: {
    AgentComposerField,
    AgentComposerInput,
    AgentComposerActions,
    AgentComposerMicrophone,
    AgentComposerCall,
    AgentComposerSubmit,
  },
  render: (args: Args) => <MockChat {...args} />,
  args: {
    placeholder: 'Type something...',
    sendDelay: 800,
    failSend: false,
    replyDelay: 0,
    disabled: false,
  },
  argTypes: {
    placeholder: { control: 'text' },
    sendDelay: { control: { type: 'number', min: 0, step: 200 } },
    failSend: { control: 'boolean' },
    replyDelay: { control: { type: 'number', min: 0, step: 500 } },
    disabled: { control: 'boolean' },
    onError: { action: 'onError' },
  },
  parameters: {
    layout: 'centered',
    actions: {
      handles: [],
    },
  },
};

export const Default: StoryObj<Args> = {};

/**
 * Every send fails. The message stays in the composer, and `onError` logs to the Actions panel,
 * where an app would show a toast.
 */
export const SendFails: StoryObj<Args> = {
  args: {
    failSend: true,
  },
};

export const Disabled: StoryObj<Args> = {
  args: {
    disabled: true,
  },
};

/**
 * The microphone couldn't start because access is blocked. Hovering or focusing it shows a tooltip
 * that says to allow it in the browser's site settings, and clicking it asks for your microphone
 * again.
 */
export const MicrophoneBlocked: StoryObj<Args> = {
  args: {
    microphoneError: Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }),
  },
};

/** Custom parts: a slot for your own actions on the left of the lower row, with the microphone and send on the right. */
export const WithActions: StoryObj<Args> = {
  render: (args: Args) => (
    <MockChat {...args}>
      <AgentComposerField className="border-input flex-col items-stretch gap-1 rounded-lg border p-2">
        <AgentComposerInput placeholder={args.placeholder} className="px-1" />
        <div className="flex items-center justify-between gap-2">
          <AgentComposerActions>
            {/* A stand-in for your own controls, such as attachments or a mode switch */}
            <div className="text-muted-foreground flex h-9 items-center rounded-md border border-dashed px-3 text-xs">
              Your actions
            </div>
          </AgentComposerActions>
          <AgentComposerActions className="gap-2">
            <AgentComposerMicrophone />
            <AgentComposerSubmit />
          </AgentComposerActions>
        </div>
      </AgentComposerField>
    </MockChat>
  ),
};

// Never started: it gives the microphone menu a room to pick a device for
const MOCK_TOKEN_SOURCE = TokenSource.literal({ serverUrl: '', participantToken: '' });

function MockCall({
  sendDelay,
  failSend,
  replyDelay,
  withVideo = false,
  ...props
}: Args & { withVideo?: boolean }) {
  const { messages, send } = useMockChat({ sendDelay, failSend, replyDelay });
  const session = useSession(MOCK_TOKEN_SOURCE);
  const microphone = useMockMicrophone();
  const [call, setCall] = useState<'off' | 'starting' | 'on'>('off');
  const [camera, setCamera] = useState(false);
  const [screenShare, setScreenShare] = useState(false);

  useEffect(() => {
    if (call !== 'starting') return;
    const timeout = setTimeout(() => setCall('on'), 1000);
    return () => clearTimeout(timeout);
  }, [call]);

  const handleCallChange = (next: boolean) => {
    setCall(next ? 'starting' : 'off');
    microphone.onListeningChange(next);
  };

  return (
    <SessionProvider session={session}>
      <div className="flex h-[480px] w-96 flex-col gap-2">
        <AgentChatTranscript messages={messages} className="flex-1" />
        <AgentComposer
          {...props}
          onSend={send}
          isInCall={call === 'on'}
          isCallPending={call === 'starting'}
          onCallChange={handleCallChange}
          isListening={microphone.listening}
          onListeningChange={microphone.onListeningChange}
          isMicrophonePending={microphone.pending}
          microphoneError={microphone.error}
          microphoneTrack={microphone.track}
        >
          {withVideo ? (
            <AgentComposerField variant="outline" className="flex-col items-stretch gap-1 pl-2">
              <AgentComposerInput placeholder={props.placeholder} className="px-1" />
              <div className="flex flex-wrap items-center gap-1">
                <AgentComposerMicrophone />
                {call === 'on' && (
                  <AgentComposerActions>
                    <AgentTrackControl
                      variant="subtle"
                      kind="videoinput"
                      source="camera"
                      aria-label="Camera"
                      tooltip="Camera"
                      deviceSelectLabel="Choose camera"
                      pressed={camera}
                      onPressedChange={setCamera}
                    />
                    <AgentTrackToggle
                      variant="subtle"
                      source="screen_share"
                      aria-label="Screen share"
                      tooltip="Screen share"
                      pressed={screenShare}
                      onPressedChange={setScreenShare}
                    />
                  </AgentComposerActions>
                )}
                <AgentComposerActions className="ml-auto gap-2">
                  <AgentComposerCall />
                  <AgentComposerSubmit />
                </AgentComposerActions>
              </div>
            </AgentComposerField>
          ) : undefined}
        </AgentComposer>
      </div>
    </SessionProvider>
  );
}

/**
 * The composer stays put during a call. The waveform starts a mock call and becomes a stop button,
 * and the microphone control beside it mutes without hanging up. It uses your real microphone.
 */
export const Call: StoryObj<Args> = {
  render: (args: Args) => <MockCall {...args} />,
};

/**
 * A call with a camera and screen share. They take more room than one row has, so the controls get
 * a row of their own under the text.
 */
export const CallWithVideo: StoryObj<Args> = {
  render: (args: Args) => <MockCall {...args} withVideo />,
};

function LiveAgentChat({ pauseAgentAudio }: Pick<AgentComposerProps, 'pauseAgentAudio'>) {
  const session = useSessionContext();
  const { messages } = useSessionMessages(session);
  const { state: agentState } = useAgent();

  return (
    <div className="flex h-[480px] w-96 flex-col gap-2">
      <AgentChatTranscript messages={messages} agentState={agentState} className="flex-1" />
      <AgentComposer placeholder="Type something..." pauseAgentAudio={pauseAgentAudio} />
      {/* Plays the agent's voice */}
      <RoomAudioRenderer />
    </div>
  );
}

/**
 * The composer with no props, talking to an agent in the shared LiveKit sandbox: typed messages go
 * to the session's chat and the microphone turns on the session's microphone. Turn on
 * `pauseAgentAudio` to hear the agent only while the microphone is on. It stays disabled until the
 * session connects, which needs `VITE_PUBLIC_LK_SANDBOX_TOKEN_SERVER_ID` in `.env`.
 */
export const LiveAgent: StoryObj<AgentComposerProps> = {
  decorators: [AgentSessionProvider],
  args: { pauseAgentAudio: false },
  render: ({ pauseAgentAudio }) => <LiveAgentChat pauseAgentAudio={pauseAgentAudio} />,
};

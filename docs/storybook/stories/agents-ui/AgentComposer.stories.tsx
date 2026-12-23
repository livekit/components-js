import React, { useRef, useState } from 'react';
import { StoryObj } from '@storybook/react-vite';
import {
  type ReceivedChatMessage,
  useAgent,
  useSessionContext,
  useSessionMessages,
} from '@livekit/components-react';
import { Participant, Room } from 'livekit-client';
import { AgentSessionProvider } from '../../.storybook/lk-decorators/AgentSessionProvider';
import {
  AgentChatTranscript,
  AgentComposer,
  AgentComposerAttachments,
  AgentComposerField,
  AgentComposerInput,
  AgentComposerSubmit,
  AgentComposerProps,
} from '@livekit/agents-ui';
import { YourAttachButton } from './YourAttachButton';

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

  const send: AgentComposerProps['onSend'] = async (message, options) => {
    await wait(sendDelay);
    if (failSend) throw new Error("Couldn't send");
    setMessages((previous) => [
      ...previous,
      {
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        message,
        from: LOCAL_PARTICIPANT,
        attachedFiles: options?.attachments,
      },
    ]);
    reply();
  };

  return { messages, send, responding };
}

function MockChat({ sendDelay, failSend, replyDelay, children, ...props }: Args) {
  const { messages, send, responding } = useMockChat({
    sendDelay,
    failSend,
    replyDelay,
  });

  return (
    <div className="flex h-[480px] w-96 flex-col gap-2">
      <AgentChatTranscript
        messages={messages}
        agentState={responding ? 'thinking' : 'listening'}
        className="flex-1"
      />
      <AgentComposer {...props} onSend={send}>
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
    AgentComposerAttachments,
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
 * Your own buttons before the text. The dashed one is a stand-in that attaches files, which the kit
 * shows above the text until they're sent. They can go without text.
 */
export const WithInputActions: StoryObj<Args> = {
  render: (args: Args) => (
    <MockChat {...args}>
      <div className="border-input flex flex-col gap-2 rounded-lg border p-2">
        <AgentComposerAttachments />
        <AgentComposerField>
          <YourAttachButton />
          <AgentComposerInput placeholder={args.placeholder} />
          <AgentComposerSubmit />
        </AgentComposerField>
      </div>
    </MockChat>
  ),
};

/** Custom parts: your own button in the text row, for something that changes the message. */
export const WithButton: StoryObj<Args> = {
  render: (args: Args) => (
    <MockChat {...args}>
      <AgentComposerField className="border-input rounded-lg border p-2">
        {/* A stand-in for your own button, dashed to set it apart from the kit's */}
        <div className="text-muted-foreground flex h-9 shrink-0 items-center rounded-md border-muted-foreground/60 border border-dashed px-2 text-xs">
          Your button
        </div>
        <AgentComposerInput placeholder={args.placeholder} />
        <AgentComposerSubmit />
      </AgentComposerField>
    </MockChat>
  ),
};

function LiveAgentChat() {
  const session = useSessionContext();
  const { messages } = useSessionMessages(session);
  const { state: agentState } = useAgent();

  return (
    <div className="flex h-[480px] w-96 flex-col gap-2">
      <AgentChatTranscript messages={messages} agentState={agentState} className="flex-1" />
      <AgentComposer placeholder="Type something..." />
    </div>
  );
}

/**
 * The composer with no props, talking to an agent in the shared LiveKit sandbox: typed messages go
 * to the session's chat. It stays disabled until the session connects, which needs
 * `VITE_PUBLIC_LK_SANDBOX_TOKEN_SERVER_ID` in `.env`.
 */
export const LiveAgent: StoryObj<AgentComposerProps> = {
  decorators: [AgentSessionProvider],
  render: () => <LiveAgentChat />,
};

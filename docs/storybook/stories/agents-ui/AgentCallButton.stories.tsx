import * as React from 'react';
import { StoryObj } from '@storybook/react-vite';
import { useSessionContext } from '@livekit/components-react';
import {
  AgentCallButton,
  type AgentCallButtonProps,
  AgentComposer,
  AgentComposerField,
  AgentComposerInput,
  AgentComposerSubmit,
  AgentDisconnectButton,
} from '@livekit/agents-ui';
import { MockCallProvider } from '../../.storybook/lk-decorators/MockCallProvider';

/** The button renders nothing during a call, so this ends it. */
function EndCall({ size }: Pick<AgentCallButtonProps, 'size'>) {
  const { isConnected } = useSessionContext();
  return isConnected && <AgentDisconnectButton size={size?.startsWith('icon') ? 'icon' : 'sm'} />;
}

export default {
  component: AgentCallButton,
  decorators: [MockCallProvider],
  render: (args: AgentCallButtonProps) => (
    <>
      <AgentCallButton {...args} />
      <EndCall size={args.size} />
    </>
  ),
  argTypes: {
    size: {
      options: ['default', 'sm', 'lg', 'icon', 'icon-sm', 'icon-lg'],
      control: { type: 'radio' },
    },
    variant: {
      options: ['default', 'outline', 'secondary', 'destructive', 'ghost', 'link'],
      control: { type: 'radio' },
    },
    children: { control: { type: 'text' } },
    connectingLabel: { control: { type: 'text' } },
    disabled: { control: { type: 'boolean' } },
    showError: { control: { type: 'boolean' } },
    onCallError: { action: 'onCallError' },
    onDeviceError: { action: 'onDeviceError' },
  },
  parameters: {
    layout: 'centered',
    actions: {
      handles: [],
    },
  },
};

/** The call is simulated. Press the button to start it, then End call to go back. */
export const Default: StoryObj<AgentCallButtonProps> = {};

/** Only the icon. Its text is the tooltip, and the name for screen readers. */
export const Icon: StoryObj<AgentCallButtonProps> = {
  args: { size: 'icon' },
};

/** The call never finishes connecting. */
export const Connecting: StoryObj<AgentCallButtonProps> = {
  args: { onStartCall: () => new Promise(() => {}) },
  play: ({ canvasElement }) => canvasElement.querySelector('button')?.click(),
};

/** Every call fails to start. Press the button to see why. */
export const CallFails: StoryObj<AgentCallButtonProps> = {
  args: { size: 'icon', onStartCall: () => Promise.reject(new Error('No token')) },
};

/** The call drops after two seconds. Start one, and the button says so when it comes back. */
export const CallDrops: StoryObj<AgentCallButtonProps> = {
  args: { size: 'icon' },
  parameters: { mockCall: 'call-drops' },
};

/** The browser blocks the microphone. Press the button to see how to fix it. */
export const MicrophoneBlocked: StoryObj<AgentCallButtonProps> = {
  args: {
    size: 'icon',
    onStartCall: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
  },
};

/** A button on its own, such as on a website, with its error in the page instead of a tooltip. Every
 * call fails to start. */
export const InlineError: StoryObj<AgentCallButtonProps> = {
  args: {
    size: 'lg',
    variant: 'default',
    children: 'Start a chat',
    showError: false,
    onStartCall: async () => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      throw new Error('No token');
    },
  },
  render: function InlineErrorStory(args) {
    const [message, setMessage] = React.useState<string>();
    return (
      <div className="flex flex-col items-center gap-2">
        <AgentCallButton
          {...args}
          onClick={() => setMessage(undefined)}
          onCallError={() => setMessage("We couldn't connect you. Try again.")}
          onDeviceError={() => setMessage('Allow your microphone to start a chat.')}
        />
        <p role="alert" className="text-destructive min-h-5 text-sm">
          {message}
        </p>
      </div>
    );
  },
};

/** In the composer's text row, beside the send button. The composer knows nothing about the call. */
export const InComposer: StoryObj<AgentCallButtonProps> = {
  args: { size: 'icon' },
  render: (args) => (
    <AgentComposer
      onSend={() => new Promise((resolve) => setTimeout(resolve, 800))}
      className="w-96"
    >
      <AgentComposerField className="border-input rounded-lg border p-2 pl-3">
        <AgentComposerInput placeholder="Type something..." />
        <AgentCallButton {...args} />
        <EndCall size={args.size} />
        <AgentComposerSubmit />
      </AgentComposerField>
    </AgentComposer>
  ),
};

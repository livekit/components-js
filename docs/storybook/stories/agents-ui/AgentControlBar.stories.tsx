import * as React from 'react';
import { StoryObj } from '@storybook/react-vite';
import { AgentSessionProvider } from '../../.storybook/lk-decorators/AgentSessionProvider';
import { MockCallProvider } from '../../.storybook/lk-decorators/MockCallProvider';
import { AgentControlBar, AgentControlBarProps } from '@livekit/agents-ui';

interface Args {
  variant: 'default' | 'outline' | 'livekit';
  isChatOpen: boolean;
  isConnected?: boolean;
  'controls.microphone': boolean;
  'controls.camera': boolean;
  'controls.screenShare': boolean;
  'controls.chat': boolean;
  'controls.leave': boolean;
}

export default {
  component: AgentControlBar,
  render: (args: Args) => {
    const props = {
      variant: args.variant,
      isChatOpen: args.isChatOpen,
      isConnected: args.isConnected,
      controls: {
        microphone: args['controls.microphone'],
        camera: args['controls.camera'],
        screenShare: args['controls.screenShare'],
        chat: args['controls.chat'],
        leave: args['controls.leave'],
      },
    };

    return <AgentControlBar {...props} className="min-w-lg  mx-auto" />;
  },
  args: {
    variant: 'default',
    isChatOpen: false,
    'controls.microphone': true,
    'controls.camera': true,
    'controls.screenShare': true,
    'controls.chat': true,
    'controls.leave': true,
    className: 'w-full',
  },
  argTypes: {
    variant: {
      options: ['default', 'outline', 'livekit'],
      control: { type: 'radio' },
    },
    isChatOpen: { control: { type: 'boolean' } },
    isConnected: { control: { type: 'boolean' } },
    'controls.microphone': { control: { type: 'boolean' } },
    'controls.camera': { control: { type: 'boolean' } },
    'controls.screenShare': { control: { type: 'boolean' } },
    'controls.chat': { control: { type: 'boolean' } },
    'controls.leave': { control: { type: 'boolean' } },
  },
  parameters: {
    layout: 'centered',
    actions: {
      handles: [],
    },
  },
};

export const Default: StoryObj<AgentControlBarProps> = {
  decorators: [AgentSessionProvider],
  args: {},
};

export const Outline: StoryObj<AgentControlBarProps> = {
  decorators: [AgentSessionProvider],
  args: {
    variant: 'outline',
  },
};

export const Livekit: StoryObj<AgentControlBarProps> = {
  decorators: [AgentSessionProvider],
  args: {
    variant: 'livekit',
  },
};

export const NoControls: StoryObj<AgentControlBarProps> = {
  decorators: [AgentSessionProvider],
  args: {
    controls: {
      microphone: false,
      camera: false,
      screenShare: false,
      chat: false,
      leave: false,
    },
  },
  render: (args: AgentControlBarProps) => {
    return (
      <>
        <p className="text-center">
          This control bar does not render
          <br />
          because <code className="text-muted-foreground text-sm">visibleControls</code> contains
          only false values.
        </p>
        <AgentControlBar {...args} className="min-w-lg  mx-auto" />
      </>
    );
  },
};

/** A stand-in for your own controls, dashed to set it apart from the kit's. */
function YourActions() {
  return (
    <div className="text-muted-foreground flex h-9 items-center rounded-md border-muted-foreground/60 border border-dashed px-2 text-xs whitespace-nowrap">
      <span className="@sm/agent-control-bar:hidden">Yours</span>
      <span className="hidden @sm/agent-control-bar:inline">Your actions</span>
    </div>
  );
}

const ALWAYS_CHAT_ARGS: Partial<AgentControlBarProps> = {
  chatMode: 'always',
  controls: { microphone: true, camera: true, screenShare: true },
  onSend: () => new Promise((resolve) => setTimeout(resolve, 800)),
};

/**
 * The text box stays open before, during, and after a call. Start a call to open the controls row.
 * On a narrow bar, the call button moves to the controls row so the text keeps its width.
 */
export const AlwaysChat: StoryObj<AgentControlBarProps> = {
  decorators: [MockCallProvider],
  args: ALWAYS_CHAT_ARGS,
  render: (args) => <AgentControlBar {...args} className="w-[min(32rem,calc(100vw-2rem))]" />,
};

/**
 * With your own controls in the controls row, such as a model selector. The dashed box marks where
 * they go, and the row is there before a call too.
 */
export const AlwaysChatWithActions: StoryObj<AgentControlBarProps> = {
  ...AlwaysChat,
  args: { ...ALWAYS_CHAT_ARGS, actions: <YourActions /> },
};

/**
 * The microphone, camera, and screen share buttons show before the call too, to choose what's on when
 * it starts. Screen share waits for the call. Nothing asks for permission until the call starts.
 */
export const AlwaysChatWithControlsBeforeCall: StoryObj<AgentControlBarProps> = {
  ...AlwaysChat,
  args: { ...ALWAYS_CHAT_ARGS, showControlsBeforeCall: true },
};

/** The same bar at several widths, on its own, with `actions`, and with `showControlsBeforeCall`. */
export const AlwaysChatWidths: StoryObj<AgentControlBarProps> = {
  ...AlwaysChat,
  args: { ...ALWAYS_CHAT_ARGS, actions: <YourActions /> },
  render: ({ actions, ...args }) => (
    <div className="flex flex-col gap-4">
      {[260, 343, 400, 512].map((width) => (
        <div key={width} className="flex flex-col gap-2">
          <span className="text-muted-foreground text-xs">{width}px</span>
          <AgentControlBar {...args} style={{ width }} />
          <AgentControlBar {...args} actions={actions} style={{ width }} />
          <AgentControlBar {...args} showControlsBeforeCall style={{ width }} />
        </div>
      ))}
    </div>
  ),
};

const ERROR_ARGS: Partial<AgentControlBarProps> = {
  controls: { microphone: true, camera: true, screenShare: true, chat: true },
};

/** Both chat modes. Start the call in the second one, and the first shows its controls too. */
const renderChatModes: StoryObj<AgentControlBarProps>['render'] = (args) => (
  <div className="flex w-[min(32rem,calc(100vw-2rem))] flex-col gap-4">
    <AgentControlBar {...args} />
    <AgentControlBar {...args} chatMode="always" />
  </div>
);

/** The agent never joins. Start the call and wait two seconds. A real call waits 20. */
export const AgentNoAnswer: StoryObj<AgentControlBarProps> = {
  decorators: [MockCallProvider],
  parameters: { mockCall: 'no-answer' },
  args: ERROR_ARGS,
  render: renderChatModes,
};

/** The agent leaves two seconds into the call. The bar waits two more, in case the call is ending. */
export const AgentLeaves: StoryObj<AgentControlBarProps> = {
  decorators: [MockCallProvider],
  parameters: { mockCall: 'agent-leaves' },
  args: ERROR_ARGS,
  render: renderChatModes,
};

/** The call drops after two seconds, and the start button says so. */
export const CallDrops: StoryObj<AgentControlBarProps> = {
  ...AlwaysChat,
  parameters: { mockCall: 'call-drops' },
};

/** Every message fails to send. The text stays, and the send button says so. */
export const SendFails: StoryObj<AgentControlBarProps> = {
  decorators: [MockCallProvider],
  args: { ...ERROR_ARGS, isChatOpen: true, onSend: () => Promise.reject(new Error('Offline')) },
  render: renderChatModes,
};

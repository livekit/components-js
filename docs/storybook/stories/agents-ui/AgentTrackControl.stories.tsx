import * as React from 'react';
import { StoryObj } from '@storybook/react-vite';
import { AgentSessionProvider } from '../../.storybook/lk-decorators/AgentSessionProvider';
import { AgentTrackControl, type AgentTrackControlProps } from '@livekit/agents-ui';
import { useAgent, useTrackToggle } from '@livekit/components-react';
import { Track } from 'livekit-client';

export default {
  component: AgentTrackControl,
  decorators: [AgentSessionProvider],
  render: (args: AgentTrackControlProps) => {
    const { microphoneTrack } = useAgent();
    const microphoneToggle = useTrackToggle({
      source: Track.Source.Microphone,
    });

    return (
      <AgentTrackControl
        {...args}
        pressed={microphoneToggle.enabled}
        onPressedChange={microphoneToggle.toggle}
        audioTrack={args.source === Track.Source.Microphone ? microphoneTrack : undefined}
      />
    );
  },
  argTypes: {
    variant: {
      options: ['default', 'outline', 'ghost'],
      control: { type: 'select' },
    },
    source: {
      options: ['microphone', 'camera', 'screen_share'],
      control: { type: 'select' },
    },
    pressed: { control: { type: 'boolean' } },
    pending: { control: { type: 'boolean' } },
    className: { control: { type: 'text' } },
  },
  parameters: {
    layout: 'centered',
    actions: {
      handles: [],
    },
  },
};

export const Default: StoryObj<AgentTrackControlProps> = {
  render: (args: AgentTrackControlProps) => {
    const [isCameraPressed, setIsCameraPressed] = React.useState(false);
    const [isMicrophonePressed, setIsMicrophonePressed] = React.useState(true);
    const [isScreenSharePressed, setIsScreenSharePressed] = React.useState(true);
    const { microphoneTrack } = useAgent();

    return (
      <div className="flex gap-2">
        <AgentTrackControl
          {...args}
          kind="audioinput"
          source={Track.Source.Microphone}
          pressed={isMicrophonePressed}
          audioTrack={microphoneTrack}
          onPressedChange={(pressed: boolean) => setIsMicrophonePressed(pressed)}
        />
        <AgentTrackControl
          {...args}
          kind="videoinput"
          source={Track.Source.Camera}
          pressed={isCameraPressed}
          onPressedChange={(pressed: boolean) => setIsCameraPressed(pressed)}
        />
        <AgentTrackControl
          {...args}
          source={Track.Source.ScreenShare}
          pressed={isScreenSharePressed}
          onPressedChange={(pressed: boolean) => setIsScreenSharePressed(pressed)}
        />
      </div>
    );
  },
  args: {},
};

export const Outlined: StoryObj<AgentTrackControlProps> = {
  args: {
    variant: 'outline',
  },
  render: (args: AgentTrackControlProps) => {
    const [isCameraPressed, setIsCameraPressed] = React.useState(true);
    const [isMicrophonePressed, setIsMicrophonePressed] = React.useState(false);
    const [isScreenSharePressed, setIsScreenSharePressed] = React.useState(true);
    const { microphoneTrack } = useAgent();

    return (
      <div className="flex gap-2">
        <AgentTrackControl
          {...args}
          kind="audioinput"
          source={Track.Source.Microphone}
          pressed={isMicrophonePressed}
          audioTrack={args.source === Track.Source.Microphone ? microphoneTrack : undefined}
          onPressedChange={(pressed: boolean) => setIsMicrophonePressed(pressed)}
        />
        <AgentTrackControl
          {...args}
          kind="videoinput"
          source={Track.Source.Camera}
          pressed={isCameraPressed}
          onPressedChange={(pressed: boolean) => setIsCameraPressed(pressed)}
        />
        <AgentTrackControl
          {...args}
          source={Track.Source.ScreenShare}
          pressed={isScreenSharePressed}
          onPressedChange={(pressed: boolean) => setIsScreenSharePressed(pressed)}
        />
      </div>
    );
  },
};

/**
 * Renders again 10 times a second with a new `onMediaDeviceError`, as an inline one does in a call.
 * The toggle stays on and keeps its device menu.
 */
export const InlineErrorCallback: StoryObj<AgentTrackControlProps> = {
  render: (args: AgentTrackControlProps) => {
    const [renders, setRenders] = React.useState(1);

    React.useEffect(() => {
      const interval = setInterval(() => setRenders((value) => value + 1), 100);
      return () => clearInterval(interval);
    }, []);

    return (
      <div className="flex flex-col items-center gap-4">
        <AgentTrackControl
          {...args}
          kind="audioinput"
          source={Track.Source.Microphone}
          pressed
          onMediaDeviceError={(error) => console.error(error)}
        />
        <p className="text-muted-foreground text-sm">Rendered {renders} times</p>
      </div>
    );
  },
};

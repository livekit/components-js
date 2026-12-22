import * as React from 'react';
import { StoryObj } from '@storybook/react-vite';
import { AgentSessionProvider } from '../../.storybook/lk-decorators/AgentSessionProvider';
import { AgentTrackToggle, AgentTrackToggleProps } from '@livekit/agents-ui';
import { Track } from 'livekit-client';
import { CircleAlertIcon } from 'lucide-react';

export default {
  component: AgentTrackToggle,
  decorators: [AgentSessionProvider],
  render: (args: AgentTrackToggleProps) => {
    const [isPressed, setIsPressed] = React.useState(
      args.source === Track.Source.Microphone ? true : false,
    );

    return (
      <AgentTrackToggle
        {...args}
        pressed={isPressed}
        onPressedChange={(pressed: boolean) => setIsPressed(pressed)}
      />
    );
  },
  args: {
    size: 'default',
  },
  argTypes: {
    size: {
      options: ['default', 'sm', 'lg'],
      control: { type: 'radio' },
    },
    variant: {
      options: ['default', 'outline'],
    },
    source: {
      options: ['microphone', 'camera', 'screen_share'],
      control: { type: 'select' },
    },
    pending: { control: { type: 'boolean' } },
    pressed: { control: { type: 'boolean' } },
    disabled: { control: { type: 'boolean' } },
    defaultPressed: { control: { type: 'boolean' } },
    className: { control: { type: 'text' } },
  },
  parameters: {
    layout: 'centered',
    actions: {
      handles: [],
    },
  },
};

export const Default: StoryObj<AgentTrackToggleProps> = {
  render: (args: AgentTrackToggleProps) => {
    const [isCameraPressed, setIsCameraPressed] = React.useState(true);
    const [isMicrophonePressed, setIsMicrophonePressed] = React.useState(false);
    const [isScreenSharePressed, setIsScreenSharePressed] = React.useState(true);

    return (
      <div className="flex gap-2">
        <AgentTrackToggle
          {...args}
          source={Track.Source.Microphone}
          pressed={isMicrophonePressed}
          onPressedChange={(pressed: boolean) => setIsMicrophonePressed(pressed)}
        />
        <AgentTrackToggle
          {...args}
          source={Track.Source.Camera}
          pressed={isCameraPressed}
          onPressedChange={(pressed: boolean) => setIsCameraPressed(pressed)}
        />
        <AgentTrackToggle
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

export const Outlined: StoryObj<AgentTrackToggleProps> = {
  args: {
    variant: 'outline',
  },
  render: (args: AgentTrackToggleProps) => {
    const [isCameraPressed, setIsCameraPressed] = React.useState(true);
    const [isMicrophonePressed, setIsMicrophonePressed] = React.useState(false);
    const [isScreenSharePressed, setIsScreenSharePressed] = React.useState(true);

    return (
      <div className="flex gap-2">
        <AgentTrackToggle
          {...args}
          source={Track.Source.Microphone}
          pressed={isMicrophonePressed}
          onPressedChange={(pressed: boolean) => setIsMicrophonePressed(pressed)}
        />
        <AgentTrackToggle
          {...args}
          source={Track.Source.Camera}
          pressed={isCameraPressed}
          onPressedChange={(pressed: boolean) => setIsCameraPressed(pressed)}
        />
        <AgentTrackToggle
          {...args}
          source={Track.Source.ScreenShare}
          pressed={isScreenSharePressed}
          onPressedChange={(pressed: boolean) => setIsScreenSharePressed(pressed)}
        />
      </div>
    );
  },
};

// Mocks of three ways to mark a toggle that has an error, so a blocked microphone doesn't look
// the same as a muted one. Each row puts the option next to a toggle without an error.
const errorStyles: {
  name: string;
  className?: string;
  badge?: 'outline' | 'solid';
}[] = [
  { name: 'No error' },
  {
    name: 'A. Warning dot',
    className:
      'relative data-[error]:after:absolute data-[error]:after:top-1 data-[error]:after:right-1 data-[error]:after:size-2 data-[error]:after:rounded-full data-[error]:after:bg-destructive data-[error]:after:ring-2 data-[error]:after:ring-background',
  },
  {
    name: 'B. Destructive border',
    className: 'data-[error]:ring-1 data-[error]:ring-destructive data-[error]:ring-inset',
  },
  { name: 'C. Alert badge', className: 'relative', badge: 'outline' },
  { name: 'D. Solid alert badge', className: 'relative', badge: 'solid' },
];

export const ErrorStyles: StoryObj<AgentTrackToggleProps> = {
  render: () => (
    <div className="grid grid-cols-[auto_repeat(4,auto)] items-center gap-x-6 gap-y-4 text-sm">
      <span />
      <span className="text-muted-foreground">Default, off</span>
      <span className="text-muted-foreground">Default, on</span>
      <span className="text-muted-foreground">Outline, off</span>
      <span className="text-muted-foreground">Outline, on</span>
      {errorStyles.map(({ name, className, badge }) => (
        <React.Fragment key={name}>
          <span>{name}</span>
          {(['default', 'outline'] as const).flatMap((variant) =>
            [false, true].map((pressed) => (
              <AgentTrackToggle
                key={`${variant}-${pressed}`}
                source={Track.Source.Microphone}
                variant={variant}
                pressed={pressed}
                className={className}
                data-error={className ? '' : undefined}
              >
                {badge === 'outline' && (
                  <CircleAlertIcon className="text-destructive fill-background absolute -top-1.5 -right-1.5 size-4!" />
                )}
                {badge === 'solid' && (
                  <CircleAlertIcon className="fill-destructive text-background absolute -top-1.5 -right-1.5 size-4!" />
                )}
              </AgentTrackToggle>
            )),
          )}
        </React.Fragment>
      ))}
    </div>
  ),
};

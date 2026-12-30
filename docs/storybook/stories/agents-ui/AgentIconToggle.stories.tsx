import * as React from 'react';
import { StoryObj } from '@storybook/react-vite';
import { MicIcon, MicOffIcon } from 'lucide-react';
import { AgentIconToggle, AgentIconToggleProps, describeMediaError } from '@livekit/agents-ui';

// Says what a press does, since the accessible name and `aria-pressed` already give the state
function microphoneTooltip(pressed: boolean, pending?: boolean) {
  if (pending) return pressed ? 'Turning off microphone…' : 'Turning on microphone…';
  return pressed ? 'Turn off microphone' : 'Turn on microphone';
}

export default {
  component: AgentIconToggle,
  render: (args: AgentIconToggleProps) => {
    const [pressed, setPressed] = React.useState(false);
    return (
      <AgentIconToggle
        {...args}
        pressed={pressed}
        onPressedChange={setPressed}
        icon={pressed ? <MicIcon /> : <MicOffIcon />}
        tooltip={args.tooltip || microphoneTooltip(pressed, args.pending)}
      />
    );
  },
  args: {
    'aria-label': 'Microphone',
  },
  argTypes: {
    pending: { control: { type: 'boolean' } },
    disabled: { control: { type: 'boolean' } },
    tooltip: { control: { type: 'text' } },
    className: { control: { type: 'text' } },
  },
  parameters: {
    layout: 'centered',
    actions: {
      handles: [],
    },
  },
};

export const Default: StoryObj<AgentIconToggleProps> = {};

export const Pending: StoryObj<AgentIconToggleProps> = {
  args: {
    pending: true,
  },
};

/** Hover or focus a toggle to see what went wrong. Screen readers announce it. */
export const Errors: StoryObj<AgentIconToggleProps> = {
  render: (args: AgentIconToggleProps) => (
    <div className="flex gap-2">
      <AgentIconToggle
        {...args}
        icon={<MicOffIcon />}
        error={describeMediaError(
          'Microphone',
          new DOMException('Permission denied', 'NotAllowedError'),
        )}
      />
      <AgentIconToggle
        {...args}
        icon={<MicOffIcon />}
        error={describeMediaError('Microphone', new Error('No device'))}
      />
    </div>
  ),
};

/** Each press fails, as on a page without microphone access. The error opens on touch screens too. */
export const FailsOnPress: StoryObj<AgentIconToggleProps> = {
  render: (args: AgentIconToggleProps) => {
    const [error, setError] = React.useState<unknown>();
    const [pending, setPending] = React.useState(false);
    return (
      <AgentIconToggle
        {...args}
        icon={<MicOffIcon />}
        tooltip={microphoneTooltip(false, pending)}
        pending={pending}
        onPressedChange={() => {
          setPending(true);
          setTimeout(() => {
            setPending(false);
            setError(new DOMException('Permission denied', 'NotAllowedError'));
          }, 600);
        }}
        error={describeMediaError('Microphone', error)}
      />
    );
  },
};

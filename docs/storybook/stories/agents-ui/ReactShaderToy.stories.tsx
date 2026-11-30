import React from 'react';
import { StoryObj } from '@storybook/react-vite';
import { AgentSessionProvider } from '../../.storybook/lk-decorators/AgentSessionProvider';
import { ReactShaderToy, ReactShaderToyProps } from '@livekit/agents-ui';

export default {
  component: ReactShaderToy,
  decorators: [AgentSessionProvider],
  render: (args: ReactShaderToyProps) => {
    return (
      <div className="aspect-square w-96">
        <ReactShaderToy {...args} />
      </div>
    );
  },
  args: {
    paused: false,
  },
  argTypes: {
    paused: { control: { type: 'boolean' } },
  },
  parameters: {
    layout: 'centered',
    actions: {
      handles: [],
    },
  },
};

export const Default: StoryObj<ReactShaderToyProps> = {
  args: {},
};

export const Basic: StoryObj<ReactShaderToyProps> = {
  args: {
    fs: `
      void main() {
        gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0);
      }
    `,
  },
};

/**
 * Holds a single frame: `iTime` stops advancing and the draw loop stops. The Aura and Wave
 * visualizers set `paused` when the user prefers reduced motion.
 */
export const Paused: StoryObj<ReactShaderToyProps> = {
  args: {
    paused: true,
  },
};

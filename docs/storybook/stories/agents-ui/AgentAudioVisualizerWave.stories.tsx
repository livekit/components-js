import * as React from 'react';
import { StoryObj } from '@storybook/react-vite';
import { AgentSessionProvider } from '../../.storybook/lk-decorators/AgentSessionProvider';
import { AgentAudioVisualizerWave, AgentAudioVisualizerWaveProps } from '@livekit/agents-ui';
import { useAgent } from '@livekit/components-react';
import { useSimulatedVolumeBands } from './useSimulatedVolumeBands';

export default {
  component: AgentAudioVisualizerWave,
  decorators: [AgentSessionProvider],
  render: (args: AgentAudioVisualizerWaveProps) => {
    const { microphoneTrack } = useAgent();

    return <AgentAudioVisualizerWave {...args} audioTrack={microphoneTrack} />;
  },
  args: {
    motion: 'auto',
    size: 'xl',
    lineWidth: 2,
    state: 'connecting',
    blur: 0.1,
    color: '#1FD5F9',
    colorShift: 0.3,
  },
  argTypes: {
    motion: {
      options: ['auto', 'full', 'calm', 'still'],
      control: { type: 'radio' },
    },
    size: {
      options: ['icon', 'sm', 'md', 'lg', 'xl'],
      control: { type: 'radio' },
    },
    state: {
      options: [
        'idle',
        'disconnected',
        'pre-connect-buffering',
        'connecting',
        'initializing',
        'listening',
        'thinking',
        'speaking',
        'failed',
      ],
      control: { type: 'radio' },
    },
    lineWidth: {
      control: { type: 'range', min: 1, max: 20, step: 1 },
    },
    blur: {
      control: { type: 'range', min: 0, max: 10, step: 0.5 },
    },
    color: {
      control: { type: 'color' },
    },
    colorShift: {
      control: { type: 'range', min: 0, max: 2, step: 0.1 },
    },
  },
  parameters: {
    layout: 'centered',
    actions: {
      handles: [],
    },
  },
};

export const Default: StoryObj<AgentAudioVisualizerWaveProps> = {
  args: {},
};

// Takes its color from a theme variable, which changes with the theme toolbar.
export const ThemeColor: StoryObj<AgentAudioVisualizerWaveProps> = {
  args: {
    color: 'var(--chart-1)',
  },
};

// Demonstrates the `volume` override prop with a simulated speech waveform instead of
// live audio.
export const OverrideVolume: StoryObj<AgentAudioVisualizerWaveProps> = {
  args: {
    state: 'speaking',
  },
  render: (args: AgentAudioVisualizerWaveProps) => {
    const { microphoneTrack } = useAgent();
    const [volume] = useSimulatedVolumeBands(1);

    return <AgentAudioVisualizerWave {...args} audioTrack={microphoneTrack} volume={volume} />;
  },
};

// No `color`: text-primary by default, or a text color class in `className`.
export const TextColorClass: StoryObj<AgentAudioVisualizerWaveProps> = {
  args: { color: undefined, size: 'lg' },
  render: (args: AgentAudioVisualizerWaveProps) => {
    const { microphoneTrack } = useAgent();

    return (
      <div className="flex gap-8">
        {[
          ['Default (text-primary)', ''],
          ['text-muted-foreground', 'text-muted-foreground'],
          ['text-[var(--chart-1)]', 'text-[var(--chart-1)]'],
        ].map(([label, className]) => (
          <div key={label} className="flex flex-col items-center gap-2">
            <AgentAudioVisualizerWave
              {...args}
              className={className}
              audioTrack={microphoneTrack}
            />
            <code className="text-xs text-foreground">{label}</code>
          </div>
        ))}
      </div>
    );
  },
};

import * as React from 'react';
import { StoryObj } from '@storybook/react-vite';
import { AgentSessionProvider } from '../../.storybook/lk-decorators/AgentSessionProvider';
import { AgentAudioVisualizerAura, AgentAudioVisualizerAuraProps } from '@livekit/agents-ui';
import { useTheme } from 'next-themes';
import { useAgent } from '@livekit/components-react';
import { useSimulatedVolumeBands } from './useSimulatedVolumeBands';

export default {
  component: AgentAudioVisualizerAura,
  decorators: [AgentSessionProvider],
  render: (args: AgentAudioVisualizerAuraProps) => {
    const { microphoneTrack } = useAgent();
    const { resolvedTheme = 'dark' } = useTheme();

    return (
      <AgentAudioVisualizerAura
        {...args}
        audioTrack={microphoneTrack}
        themeMode={resolvedTheme as 'dark' | 'light'}
      />
    );
  },
  args: {
    motion: 'auto',
    size: 'xl',
    color: '#1FD5F9',
    colorShift: 0.1,
    state: 'connecting',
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
    color: {
      control: { type: 'color' },
    },
    colorShift: {
      control: { type: 'range', min: 0, max: 2, step: 0.01 },
    },
    className: { control: { type: 'text' } },
  },
  parameters: {
    layout: 'centered',
    actions: {
      handles: [],
    },
  },
};

export const Default: StoryObj<AgentAudioVisualizerAuraProps> = {
  args: {},
};

// Omits `themeMode`, so Aura follows the `dark` class that the theme toolbar sets on `<html>`.
export const PageTheme: StoryObj<AgentAudioVisualizerAuraProps> = {
  render: (args: AgentAudioVisualizerAuraProps) => {
    const { microphoneTrack } = useAgent();

    return <AgentAudioVisualizerAura {...args} audioTrack={microphoneTrack} />;
  },
};

// Takes its color from a theme variable, which changes with the theme toolbar.
export const ThemeColor: StoryObj<AgentAudioVisualizerAuraProps> = {
  args: {
    color: 'var(--chart-1)',
  },
  render: PageTheme.render,
};

// Demonstrates the `volume` override prop with a simulated speech waveform instead of
// live audio.
export const OverrideVolume: StoryObj<AgentAudioVisualizerAuraProps> = {
  args: {
    state: 'speaking',
  },
  render: (args: AgentAudioVisualizerAuraProps) => {
    const { microphoneTrack } = useAgent();
    const { resolvedTheme = 'dark' } = useTheme();
    const [volume] = useSimulatedVolumeBands(1);

    return (
      <AgentAudioVisualizerAura
        {...args}
        audioTrack={microphoneTrack}
        volume={volume}
        themeMode={resolvedTheme as 'dark' | 'light'}
      />
    );
  },
};

// No `color`: text-primary by default, or a text color class in `className`.
export const TextColorClass: StoryObj<AgentAudioVisualizerAuraProps> = {
  args: { color: undefined, size: 'lg' },
  render: (args: AgentAudioVisualizerAuraProps) => {
    const { microphoneTrack } = useAgent();
    const { resolvedTheme = 'dark' } = useTheme();
    return (
      <div className="flex gap-8">
        {[
          ['Default (text-primary)', ''],
          ['text-muted-foreground', 'text-muted-foreground'],
          ['text-[var(--chart-1)]', 'text-[var(--chart-1)]'],
        ].map(([label, className]) => (
          <div key={label} className="flex flex-col items-center gap-2">
            <AgentAudioVisualizerAura
              {...args}
              className={className}
              audioTrack={microphoneTrack}
              themeMode={resolvedTheme as 'dark' | 'light'}
            />
            <code className="text-xs text-foreground">{label}</code>
          </div>
        ))}
      </div>
    );
  },
};

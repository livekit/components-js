import * as React from 'react';
import { StoryObj } from '@storybook/react-vite';
import { AgentSessionProvider } from '../../.storybook/lk-decorators/AgentSessionProvider';
import {
  AgentAudioVisualizerEyes,
  AgentAudioVisualizerEyesProps,
  type AgentEyesBodyShape,
} from '@livekit/agents-ui';
import { useAgent, type AgentMood } from '@livekit/components-react';
import { useSimulatedVolumeBands } from './useSimulatedVolumeBands';

const STATES = [
  'idle',
  'disconnected',
  'pre-connect-buffering',
  'connecting',
  'initializing',
  'listening',
  'thinking',
  'speaking',
  'failed',
];

const MOODS: AgentMood[] = [
  'excited',
  'happy',
  'playful',
  'curious',
  'surprised',
  'hopeful',
  'empathetic',
  'sad',
  'angry',
  'anxious',
  'calm',
];

const BODY_SHAPES: AgentEyesBodyShape[] = [
  'circle',
  'squircle',
  'square',
  'pill',
  'hexagon',
  'triangle',
  'cloud',
  'blob',
  'drop',
  'ghost',
  'none',
];

export default {
  component: AgentAudioVisualizerEyes,
  decorators: [AgentSessionProvider],
  render: (args: AgentAudioVisualizerEyesProps) => {
    const { microphoneTrack } = useAgent();
    return <AgentAudioVisualizerEyes {...args} audioTrack={microphoneTrack} />;
  },
  args: {
    motion: 'auto',
    size: 'xl',
    state: 'listening',
    mood: null,
    shape: 'circle',
    fill: 'solid',
    outline: false,
    eyeShape: 'tall',
    eyeSize: 'm',
    eyeGap: 'normal',
    friendliness: 'rounded',
    sockets: false,
    reflection: false,
    mouth: 'none',
    mouthSize: 'm',
    volumeGain: 2.5,
    volumeScale: 0.1,
    lipSync: false,
    followMouse: true,
    followRadius: 0.9,
    turn: 0,
    blink: true,
  },
  argTypes: {
    motion: { options: ['auto', 'full', 'calm', 'still'], control: { type: 'radio' } },
    size: { options: ['icon', 'sm', 'md', 'lg', 'xl'], control: { type: 'radio' } },
    state: { options: STATES, control: { type: 'radio' } },
    mood: {
      options: [null, ...MOODS],
      control: { type: 'select', labels: { null: 'none' } },
    },
    color: { control: { type: 'color' } },
    shape: { options: BODY_SHAPES, control: { type: 'select' } },
    fill: { options: ['solid', 'none'], control: { type: 'radio' } },
    eyeShape: { options: ['tall', 'round'], control: { type: 'radio' } },
    eyeSize: { options: ['s', 'm', 'l'], control: { type: 'radio' } },
    eyeGap: { options: ['close', 'normal', 'wide'], control: { type: 'radio' } },
    friendliness: { options: ['sharp', 'medium', 'rounded'], control: { type: 'radio' } },
    eyeColor: { control: { type: 'color' } },
    mouth: { options: ['none', 'line', 'slot'], control: { type: 'radio' } },
    mouthSize: { options: ['s', 'm', 'l'], control: { type: 'radio' } },
    mouthColor: { control: { type: 'color' } },
    viseme: {
      options: [undefined, 'rest', 'ah', 'ee', 'oh', 'oo', 'mm', 'ff'],
      control: { type: 'select', labels: { undefined: 'from audio' } },
    },
    volume: { control: { type: 'range', min: 0, max: 1, step: 0.01 } },
    volumeGain: { control: { type: 'range', min: 0, max: 10, step: 0.1 } },
    volumeScale: { control: { type: 'range', min: 0, max: 0.5, step: 0.01 } },
    followRadius: { control: { type: 'range', min: 0.1, max: 3, step: 0.1 } },
    turn: { control: { type: 'range', min: 0, max: 1, step: 0.05 } },
    className: { control: { type: 'text' } },
    audioTrack: { table: { disable: true } },
    controlRef: { table: { disable: true } },
    lookAt: { table: { disable: true } },
  },
  parameters: {
    layout: 'centered',
    actions: {
      handles: [],
    },
  },
};

export const Default: StoryObj<AgentAudioVisualizerEyesProps> = {
  args: {},
};

// A rounded face with a mouth, sockets and a catchlight, turning toward the pointer.
export const Character: StoryObj<AgentAudioVisualizerEyesProps> = {
  args: {
    state: 'idle',
    shape: 'squircle',
    color: '#f5b84d',
    eyeShape: 'round',
    eyeSize: 'l',
    sockets: true,
    reflection: true,
    mouth: 'line',
    turn: 0.6,
  },
};

// Eyes with no body take the visualizer's color.
export const EyesOnly: StoryObj<AgentAudioVisualizerEyesProps> = {
  args: {
    shape: 'none',
    state: 'idle',
  },
};

// Every Expressive Mode mood, layered on the listening state.
export const Moods: StoryObj<AgentAudioVisualizerEyesProps> = {
  args: { size: 'md', mouth: 'line', followMouse: false },
  render: (args: AgentAudioVisualizerEyesProps) => (
    <div className="grid grid-cols-4 gap-8">
      {[null, ...MOODS].map((mood) => (
        <div key={mood ?? 'none'} className="flex flex-col items-center gap-2">
          <AgentAudioVisualizerEyes {...args} mood={mood} />
          <code className="text-xs text-foreground">{mood ?? 'none'}</code>
        </div>
      ))}
    </div>
  ),
};

// Every agent state.
export const States: StoryObj<AgentAudioVisualizerEyesProps> = {
  args: { size: 'md', mouth: 'line', followMouse: false },
  render: (args: AgentAudioVisualizerEyesProps) => (
    <div className="grid grid-cols-3 gap-8">
      {STATES.map((state) => (
        <div key={state} className="flex flex-col items-center gap-2">
          <AgentAudioVisualizerEyes
            {...args}
            state={state as AgentAudioVisualizerEyesProps['state']}
          />
          <code className="text-xs text-foreground">{state}</code>
        </div>
      ))}
    </div>
  ),
};

// Every body shape, filled and as an outline.
export const BodyShapes: StoryObj<AgentAudioVisualizerEyesProps> = {
  args: { size: 'md', state: 'idle' },
  render: (args: AgentAudioVisualizerEyesProps) => (
    <div className="grid grid-cols-6 gap-8">
      {BODY_SHAPES.flatMap((shape) =>
        (['solid', 'none'] as const).map((fill) => (
          <div key={`${shape}-${fill}`} className="flex flex-col items-center gap-2">
            <AgentAudioVisualizerEyes
              {...args}
              shape={shape}
              fill={fill}
              outline={fill === 'none'}
            />
            <code className="text-xs text-foreground">
              {shape}
              {fill === 'none' ? ' outline' : ''}
            </code>
          </div>
        )),
      )}
    </div>
  ),
};

// Demonstrates the `volume` override prop with a simulated speech waveform instead of
// live audio. The mouth opens with the level.
export const OverrideVolume: StoryObj<AgentAudioVisualizerEyesProps> = {
  args: {
    state: 'speaking',
    mouth: 'line',
  },
  render: (args: AgentAudioVisualizerEyesProps) => {
    const [volume] = useSimulatedVolumeBands(1);
    return <AgentAudioVisualizerEyes {...args} volume={volume} />;
  },
};

// No `color`: text-primary by default, or a text color class in `className`.
export const TextColorClass: StoryObj<AgentAudioVisualizerEyesProps> = {
  args: { color: undefined, size: 'lg', state: 'idle' },
  render: (args: AgentAudioVisualizerEyesProps) => (
    <div className="flex gap-8">
      {[
        ['Default (text-primary)', ''],
        ['text-muted-foreground', 'text-muted-foreground'],
        ['text-[var(--chart-1)]', 'text-[var(--chart-1)]'],
      ].map(([label, className]) => (
        <div key={label} className="flex flex-col items-center gap-2">
          <AgentAudioVisualizerEyes {...args} className={className} />
          <code className="text-xs text-foreground">{label}</code>
        </div>
      ))}
    </div>
  ),
};
